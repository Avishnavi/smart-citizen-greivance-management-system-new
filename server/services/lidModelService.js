'use strict';

/**
 * Local ML Language Identification Bridge (Model A: TF-IDF + Logistic Regression)
 * ─────────────────────────────────────────────────────────────────────────────
 * Safely invokes the offline-trained 4-class scikit-learn pipeline saved in
 * language-id-model/models/logistic_regression/tfidf_logreg_pipeline.joblib
 * via a persistent Python stdio worker using the isolated .venv interpreter.
 *
 * Reliability & Lifecycle Design:
 * - Never blocks Node startup or CLI test exit (uses .unref() and idle cleanup).
 * - Uses a 15s cold-start timeout (configurable via LID_STARTUP_TIMEOUT_MS) to
 *   accommodate Windows CPU Python/scikit-learn imports cleanly.
 * - Transient timeouts or unexpected worker exits trigger brief cooldowns rather
 *   than permanently disabling ML detection; only genuine configuration issues
 *   (DISABLE_ML_LID=1 or missing python/script/model artifacts) report unavailable.
 * - Tracks intentional shutdowns separately and guards against stale process events
 *   to prevent duplicate workers or hanging background processes.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const readline = require('readline');

const REPO_ROOT = path.resolve(__dirname, '../..');
const DEFAULT_PYTHON_WIN = path.join(REPO_ROOT, 'language-id-model', '.venv', 'Scripts', 'python.exe');
const DEFAULT_PYTHON_UNIX = path.join(REPO_ROOT, 'language-id-model', '.venv', 'bin', 'python');
const WORKER_SCRIPT = path.join(REPO_ROOT, 'server', 'scripts', 'lid_worker.py');
const MODEL_ARTIFACT = path.join(
  REPO_ROOT,
  'language-id-model',
  'models',
  'logistic_regression',
  'tfidf_logreg_pipeline.joblib'
);
const LABEL_MAPPING = path.join(
  REPO_ROOT,
  'language-id-model',
  'models',
  'logistic_regression',
  'label_mapping.json'
);

const IDLE_SHUTDOWN_MS = 10000;
const REQUEST_TIMEOUT_MS = 2500;
const TRANSIENT_COOLDOWN_MS = 3000;

function getStartupTimeoutMs() {
  const raw = Number(process.env.LID_STARTUP_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw >= 50) return raw;
  return 15000;
}

let workerProc = null;
let workerRl = null;
let readyPromise = null;
let isWorkerReady = false;
let nextReqId = 1;
let idleTimer = null;
let transientCooldownUntil = 0;
let lastTransientError = null;
const intentionalShutdownProcs = new WeakSet();
const pendingRequests = new Map();

function resolvePythonExecutable() {
  if (process.env.LID_PYTHON_EXECUTABLE) {
    return fs.existsSync(process.env.LID_PYTHON_EXECUTABLE)
      ? { path: process.env.LID_PYTHON_EXECUTABLE, reason: null }
      : { path: null, reason: 'Configured LID_PYTHON_EXECUTABLE path does not exist' };
  }
  if (fs.existsSync(DEFAULT_PYTHON_WIN)) return { path: DEFAULT_PYTHON_WIN, reason: null };
  if (fs.existsSync(DEFAULT_PYTHON_UNIX)) return { path: DEFAULT_PYTHON_UNIX, reason: null };
  return { path: null, reason: 'Isolated Python .venv interpreter not found' };
}

function getArtifactPaths() {
  return {
    workerScript: process.env.LID_WORKER_SCRIPT || WORKER_SCRIPT,
    modelArtifact: process.env.LID_MODEL_ARTIFACT || MODEL_ARTIFACT,
    labelMapping: process.env.LID_LABEL_MAPPING || LABEL_MAPPING,
  };
}

/**
 * Checks permanent configuration availability (and reports any active transient cooldown).
 */
function isMlLidAvailable() {
  if (process.env.DISABLE_ML_LID === '1') {
    return { available: false, reason: 'Disabled via DISABLE_ML_LID=1', permanent: true };
  }
  const py = resolvePythonExecutable();
  if (!py.path) {
    return { available: false, reason: py.reason, permanent: true };
  }
  const artifacts = getArtifactPaths();
  if (
    !fs.existsSync(artifacts.workerScript) ||
    !fs.existsSync(artifacts.modelArtifact) ||
    !fs.existsSync(artifacts.labelMapping)
  ) {
    return {
      available: false,
      reason: 'LID worker script or Model A artifacts missing',
      permanent: true,
    };
  }

  const now = Date.now();
  const inCooldown = transientCooldownUntil > now;
  return {
    available: true,
    permanent: false,
    pythonPath: py.path,
    inCooldown,
    cooldownRemainingMs: inCooldown ? transientCooldownUntil - now : 0,
    lastTransientError,
    workerActive: Boolean(workerProc && isWorkerReady),
  };
}

function resetIdleTimer() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (workerProc) {
    idleTimer = setTimeout(() => {
      if (pendingRequests.size === 0) {
        shutdownLidWorker();
      }
    }, IDLE_SHUTDOWN_MS);
    if (typeof idleTimer.unref === 'function') {
      idleTimer.unref();
    }
  }
}

function resolveAllPendingNull() {
  for (const [, entry] of pendingRequests.entries()) {
    clearTimeout(entry.timer);
    entry.resolve(null);
  }
  pendingRequests.clear();
}

function terminateChildProcess(proc) {
  if (!proc) return;
  intentionalShutdownProcs.add(proc);
  try {
    if (proc.stdin && !proc.stdin.destroyed) {
      proc.stdin.end();
    }
  } catch {
    // ignore
  }
  try {
    if (!proc.killed) {
      proc.kill();
    }
  } catch {
    // ignore
  }
}

function shutdownLidWorker() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (workerRl) {
    try {
      workerRl.close();
    } catch {
      // ignore
    }
    workerRl = null;
  }
  if (workerProc) {
    const proc = workerProc;
    workerProc = null;
    terminateChildProcess(proc);
  }
  isWorkerReady = false;
  readyPromise = null;
  resolveAllPendingNull();
}

function recordTransientFailure(reason) {
  lastTransientError = reason;
  transientCooldownUntil = Date.now() + TRANSIENT_COOLDOWN_MS;
}

function ensureWorkerStarted() {
  const status = isMlLidAvailable();
  if (!status.available) {
    return Promise.resolve(false);
  }
  if (status.inCooldown) {
    return Promise.resolve(false);
  }
  if (isWorkerReady && workerProc) {
    resetIdleTimer();
    return Promise.resolve(true);
  }
  if (readyPromise) {
    return readyPromise;
  }

  readyPromise = new Promise((resolve) => {
    let settled = false;
    let spawnedChild = null;
    let localRl = null;

    const finish = (ok, transientErr = null) => {
      if (settled) return;
      settled = true;
      if (!ok) {
        if (transientErr) {
          recordTransientFailure(transientErr);
        }
        if (localRl) {
          try {
            localRl.close();
          } catch {
            // ignore
          }
          if (workerRl === localRl) workerRl = null;
        }
        if (spawnedChild) {
          if (workerProc === spawnedChild) {
            workerProc = null;
            isWorkerReady = false;
            readyPromise = null;
          }
          terminateChildProcess(spawnedChild);
        }
      }
      resolve(ok);
    };

    try {
      const child = spawn(status.pythonPath, [getArtifactPaths().workerScript], {
        cwd: REPO_ROOT,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });

      spawnedChild = child;
      workerProc = child;
      if (typeof child.unref === 'function') child.unref();
      if (child.stdin && typeof child.stdin.unref === 'function') child.stdin.unref();
      if (child.stdout && typeof child.stdout.unref === 'function') child.stdout.unref();
      if (child.stderr && typeof child.stderr.unref === 'function') child.stderr.unref();

      const startupTimeoutMs = getStartupTimeoutMs();
      const startupTimer = setTimeout(() => {
        finish(false, `LID worker startup timed out after ${startupTimeoutMs}ms`);
      }, startupTimeoutMs);

      const rl = readline.createInterface({ input: child.stdout });
      localRl = rl;
      workerRl = rl;

      rl.on('line', (line) => {
        if (workerProc !== child) return;
        let msg = null;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }

        if (!isWorkerReady && Object.prototype.hasOwnProperty.call(msg, 'ready')) {
          clearTimeout(startupTimer);
          if (msg.ready) {
            isWorkerReady = true;
            lastTransientError = null;
            transientCooldownUntil = 0;
            resetIdleTimer();
            finish(true);
          } else {
            finish(false, msg.error || 'LID worker reported not ready');
          }
          return;
        }

        if (msg && msg.id !== undefined && pendingRequests.has(msg.id)) {
          const entry = pendingRequests.get(msg.id);
          pendingRequests.delete(msg.id);
          clearTimeout(entry.timer);
          resetIdleTimer();
          entry.resolve(msg.ok ? msg : null);
        }
      });

      child.on('error', (err) => {
        clearTimeout(startupTimer);
        if (workerProc === child) {
          resolveAllPendingNull();
        }
        finish(false, err?.message || 'LID worker spawn error');
      });

      child.on('exit', (code) => {
        clearTimeout(startupTimer);
        const wasIntentional = intentionalShutdownProcs.has(child);
        if (workerProc === child) {
          resolveAllPendingNull();
          workerProc = null;
          workerRl = null;
          isWorkerReady = false;
          readyPromise = null;
        }
        if (!wasIntentional && (code !== 0 || !settled)) {
          finish(false, code ? `LID worker exited unexpectedly with code ${code}` : 'LID worker exited unexpectedly');
        } else {
          finish(false, null);
        }
      });
    } catch (err) {
      finish(false, err?.message || 'Failed to spawn LID worker');
    }
  });

  return readyPromise;
}

/**
 * Predict 4-class language probabilities using local Model A (TF-IDF + LogReg).
 * Returns null cleanly if the ML worker is unavailable, disabled, in transient cooldown, or times out.
 *
 * @param {string} text
 * @returns {Promise<object|null>}
 */
async function predictLanguageML(text) {
  if (!text || typeof text !== 'string' || !text.trim()) return null;

  const ready = await ensureWorkerStarted();
  if (!ready || !workerProc || !workerProc.stdin || workerProc.stdin.destroyed) {
    return null;
  }

  const reqId = nextReqId++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (pendingRequests.has(reqId)) {
        pendingRequests.delete(reqId);
        resolve(null);
      }
    }, REQUEST_TIMEOUT_MS);

    pendingRequests.set(reqId, { resolve, timer });
    try {
      workerProc.stdin.write(JSON.stringify({ id: reqId, text }) + '\n');
      resetIdleTimer();
    } catch {
      clearTimeout(timer);
      pendingRequests.delete(reqId);
      resolve(null);
    }
  });
}

function resetTransientLidState() {
  transientCooldownUntil = 0;
  lastTransientError = null;
}

module.exports = {
  isMlLidAvailable,
  predictLanguageML,
  shutdownLidWorker,
  resetTransientLidState,
  getStartupTimeoutMs,
};
