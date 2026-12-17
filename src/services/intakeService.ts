import { fetchApi, getAuthToken } from './api';
import type { Complaint } from '../types';

export const GUEST_INTAKE_STORAGE_KEY = 'smart_city_guest_intake_session_v1';
export const ACTIVE_INTAKE_STORAGE_KEY = 'smart_city_active_intake_session_v1';
export const EXPLICIT_LOGOUT_EVENT = 'smart_city_explicit_logout';

export interface GuestSessionCredentials {
  sessionId: string;
  guestToken: string;
}

export function saveGuestSessionCredentials(creds: GuestSessionCredentials): void {
  try {
    localStorage.setItem(GUEST_INTAKE_STORAGE_KEY, JSON.stringify(creds));
  } catch {
    // ignore storage errors
  }
}

export function getGuestSessionCredentials(): GuestSessionCredentials | null {
  try {
    const raw = localStorage.getItem(GUEST_INTAKE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.sessionId === 'string' &&
      parsed.sessionId.trim() &&
      typeof parsed.guestToken === 'string' &&
      parsed.guestToken.trim().length >= 32
    ) {
      return { sessionId: parsed.sessionId.trim(), guestToken: parsed.guestToken.trim() };
    }
  } catch {
    // ignore corrupt storage
  }
  return null;
}

export function clearGuestSessionCredentials(): void {
  try {
    localStorage.removeItem(GUEST_INTAKE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function saveActiveIntakeSessionId(sessionId: string): void {
  try {
    if (sessionId && sessionId.trim()) {
      localStorage.setItem(ACTIVE_INTAKE_STORAGE_KEY, sessionId.trim());
    }
  } catch {
    // ignore
  }
}

export function getActiveIntakeSessionId(): string | null {
  try {
    const val = localStorage.getItem(ACTIVE_INTAKE_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function clearStoredIntakeSessions(): void {
  clearGuestSessionCredentials();
  try {
    localStorage.removeItem(ACTIVE_INTAKE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function getGuestHeaderForSession(sessionId: string): Record<string, string> {
  if (getAuthToken()) return {};
  const creds = getGuestSessionCredentials();
  if (creds && creds.sessionId === sessionId) {
    return { 'x-intake-guest-token': creds.guestToken };
  }
  return {};
}

export type IntakeLanguagePref = 'auto' | 'English' | 'Tamil' | 'Tanglish';

export interface IntakeLocation {
  area: string | null;
  street: string | null;
  landmark: string | null;
  ward: string | null;
  addressText: string | null;
  exact_location_known: boolean | null;
  latitude: number | null;
  longitude: number | null;
}

export interface IntakeDetectedIssue {
  id: string;
  category: string;
  issue: string;
  suggestedDepartment: string;
  description: string;
  selectedForSubmission: boolean;
}

export interface IntakeExtractedState {
  language: string;
  preferredResponseLanguage: string;
  category: string | null;
  issue: string | null;
  description: string;
  originalMessages: string[];
  location: IntakeLocation;
  duration: string | null;
  severity_indicators: string[];
  impact: string | null;
  supporting_evidence: string[];
  missing_information: string[];
  unknown_information: string[];
  contradictions: string[];
  confirmed_fields: {
    location: boolean;
    duration: boolean;
    impact: boolean;
    issue: boolean;
  };
  inferred_fields: {
    categoryConfidence: number;
    suggestedDepartment: string | null;
    supportingDepartments: string[];
  };
  multiple_issues_detected: boolean;
  issues_detected: IntakeDetectedIssue[];
  requires_clarification: boolean;
  clarification_reason: string | null;
  non_complaint_flag: boolean;
  injection_flagged: boolean;
  complaint_ready: boolean;
}

export interface IntakeChatMessage {
  id: string;
  sender: 'citizen' | 'assistant';
  text: string;
  detectedLanguage?: string;
  responseMode?: string;
  suggestedOptions?: string[];
  inputModality?: 'text' | 'voice' | 'chip' | 'edit';
  attachments?: string[];
  timestamp: string;
}

export interface IntakeSessionResponse {
  sessionId: string;
  status: 'active' | 'ready' | 'submitted' | 'abandoned';
  isGuest?: boolean;
  guestToken?: string;
  preferredLanguage: IntakeLanguagePref;
  messages: IntakeChatMessage[];
  extractedState: IntakeExtractedState;
  submittedComplaintIds?: string[];
}

export interface IntakeTurnResponse {
  sessionId: string;
  status: 'active' | 'ready' | 'submitted' | 'abandoned';
  detectedLanguage: string;
  responseMode: string;
  llmProviderUsed: string;
  citizenMessage: IntakeChatMessage;
  assistantMessage: IntakeChatMessage;
  extractedState: IntakeExtractedState;
}

export interface IntakeSubmitResponse {
  sessionId: string;
  submittedComplaintIds: string[];
  complaints?: any[];
}

let pendingClaimPromise: Promise<IntakeSessionResponse | null> | null = null;
let pendingClaimSessionId: string | null = null;
let pendingInitPromise: Promise<IntakeSessionResponse> | null = null;

export async function createIntakeSession(
  preferredLanguage: IntakeLanguagePref = 'auto'
): Promise<IntakeSessionResponse> {
  const created = await fetchApi<IntakeSessionResponse>('/ai/intake/session', {
    method: 'POST',
    body: JSON.stringify({ preferredLanguage }),
  });

  if (created.isGuest && created.guestToken) {
    saveGuestSessionCredentials({
      sessionId: created.sessionId,
      guestToken: created.guestToken,
    });
  } else {
    clearGuestSessionCredentials();
  }
  saveActiveIntakeSessionId(created.sessionId);

  return created;
}

export async function getOrCreateIntakeSession(options?: {
  preferredLanguage?: IntakeLanguagePref;
  candidateSessionId?: string | null;
  forceNew?: boolean;
}): Promise<IntakeSessionResponse> {
  const langPref = options?.preferredLanguage || 'auto';

  if (options?.forceNew) {
    clearStoredIntakeSessions();
    pendingInitPromise = createIntakeSession(langPref).finally(() => {
      pendingInitPromise = null;
    });
    return pendingInitPromise;
  }

  if (pendingInitPromise) {
    return pendingInitPromise;
  }

  pendingInitPromise = (async () => {
    if (getAuthToken()) {
      await claimPendingGuestSession();
    }

    const candidateId = options?.candidateSessionId || getActiveIntakeSessionId();
    if (candidateId) {
      try {
        const existing = await getIntakeSession(candidateId);
        if (existing && existing.status !== 'submitted') {
          saveActiveIntakeSessionId(existing.sessionId);
          return existing;
        }
      } catch {
        clearStoredIntakeSessions();
      }
    }

    return createIntakeSession(langPref);
  })().finally(() => {
    pendingInitPromise = null;
  });

  return pendingInitPromise;
}

export async function getIntakeSession(sessionId: string): Promise<IntakeSessionResponse> {
  return fetchApi<IntakeSessionResponse>(`/ai/intake/session/${encodeURIComponent(sessionId)}`, {
    headers: getGuestHeaderForSession(sessionId),
  });
}

export async function claimGuestIntakeSession(
  sessionId: string,
  guestToken: string
): Promise<IntakeSessionResponse> {
  return fetchApi<IntakeSessionResponse>('/ai/intake/claim', {
    method: 'POST',
    body: JSON.stringify({ sessionId, guestToken }),
  });
}

export async function claimPendingGuestSession(): Promise<IntakeSessionResponse | null> {
  if (!getAuthToken()) return null;
  const creds = getGuestSessionCredentials();
  if (!creds) return null;

  if (pendingClaimPromise && pendingClaimSessionId === creds.sessionId) {
    return pendingClaimPromise;
  }

  pendingClaimSessionId = creds.sessionId;
  pendingClaimPromise = claimGuestIntakeSession(creds.sessionId, creds.guestToken)
    .then((session) => {
      clearGuestSessionCredentials();
      saveActiveIntakeSessionId(session.sessionId);
      return session;
    })
    .catch((err: any) => {
      if (err?.statusCode === 401 || err?.statusCode === 403 || err?.statusCode === 404) {
        clearGuestSessionCredentials();
      }
      return null;
    })
    .finally(() => {
      pendingClaimPromise = null;
      pendingClaimSessionId = null;
    });

  return pendingClaimPromise;
}

export async function sendIntakeMessage(payload: {
  sessionId: string;
  message: string;
  attachments?: string[];
  inputModality?: 'text' | 'voice' | 'chip' | 'edit';
  preferredLanguage?: IntakeLanguagePref;
}): Promise<IntakeTurnResponse> {
  return fetchApi<IntakeTurnResponse>('/ai/intake/message', {
    method: 'POST',
    headers: getGuestHeaderForSession(payload.sessionId),
    body: JSON.stringify(payload),
  });
}

export async function updateIntakeSummary(
  sessionId: string,
  updates: {
    description?: string;
    location?: Partial<IntakeLocation>;
    duration?: string;
    impact?: string;
    issues_detected?: IntakeDetectedIssue[];
    preferredLanguage?: IntakeLanguagePref;
  }
): Promise<IntakeSessionResponse> {
  return fetchApi<IntakeSessionResponse>(`/ai/intake/session/${encodeURIComponent(sessionId)}`, {
    method: 'PATCH',
    headers: getGuestHeaderForSession(sessionId),
    body: JSON.stringify(updates),
  });
}

export async function confirmAndSubmitIntake(payload: {
  sessionId: string;
  confirmedByCitizen: boolean;
  idempotencyKey: string;
  locationOverride?: {
    address?: string;
    ward?: string;
    zone?: string;
    landmark?: string;
    latitude?: number;
    longitude?: number;
  };
  imageUrls?: string[];
}): Promise<IntakeSubmitResponse> {
  return fetchApi<IntakeSubmitResponse>('/ai/intake/submit', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function mapSubmittedToFrontendComplaint(raw: any): Complaint {
  return {
    id: raw.complaintId || raw._id,
    userId: raw.citizenId || 'CIT-USER',
    description: raw.description,
    imageUrls: raw.imageUrls || [],
    category: raw.category || 'Other',
    department: raw.routing?.departmentName || 'Public Health & Sanitation',
    location: raw.location || {
      latitude: 13.0827,
      longitude: 80.2707,
      address: 'Chennai Municipal Area',
    },
    duplicateStatus: 'none',
    priority:
      raw.priority === 'CRITICAL' || raw.priority === 'HIGH'
        ? 'High'
        : raw.priority === 'LOW'
        ? 'Low'
        : 'Medium',
    status: 'Pending',
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
    timeline: [],
  };
}
