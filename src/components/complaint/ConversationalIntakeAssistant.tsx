import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bot,
  Send,
  Mic,
  MicOff,
  Languages,
  AlertTriangle,
  HelpCircle,
  Edit3,
  Save,
  RotateCcw,
  RefreshCw,
  MapPin,
  Clock,
  ShieldCheck,
  Image as ImageIcon,
  ArrowRight,
  Layers,
  User as UserIcon,
  LogIn,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useComplaints } from '../../context/ComplaintContext';
import { ImageUploader } from './ImageUploader';
import {
  claimPendingGuestSession,
  clearStoredIntakeSessions,
  getActiveIntakeSessionId,
  getOrCreateIntakeSession,
  sendIntakeMessage,
  updateIntakeSummary,
  confirmAndSubmitIntake,
  mapSubmittedToFrontendComplaint,
  type IntakeChatMessage,
  type IntakeExtractedState,
  type IntakeLanguagePref,
} from '../../services/intakeService';
import type { Complaint } from '../../types';

interface ConversationalIntakeAssistantProps {
  onComplaintSubmitted: (primaryComplaint: Complaint, allCreatedCount: number) => void;
  onTransferToManualWizard: (
    state: IntakeExtractedState,
    imageUrls: string[],
    sessionId?: string | null
  ) => void;
  onSwitchToManual?: () => void;
}

export const ConversationalIntakeAssistant: React.FC<ConversationalIntakeAssistantProps> = ({
  onComplaintSubmitted,
  onTransferToManualWizard,
  onSwitchToManual,
}) => {
  const { isAuthenticated, user } = useAuth();
  const { draft, updateDraft, resetDraft, setPendingNavigation } = useComplaints();
  const navigate = useNavigate();
  const [sessionId, setSessionId] = useState<string | null>(draft.intakeSessionId || getActiveIntakeSessionId() || null);
  const [messages, setMessages] = useState<IntakeChatMessage[]>([]);
  const [extractedState, setExtractedState] = useState<IntakeExtractedState | null>(draft.intakeState || null);
  const [preferredLanguage, setPreferredLanguage] = useState<IntakeLanguagePref>('auto');

  const [inputText, setInputText] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>(draft.imageUrls || []);
  const [showAttachmentDrawer, setShowAttachmentDrawer] = useState(false);

  const [isInitializing, setIsInitializing] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastFailedMessage, setLastFailedMessage] = useState<string | null>(null);

  // Voice dictation inside chat
  const [isListening, setIsListening] = useState(false);
  const [speechLang, setSpeechLang] = useState<'en-IN' | 'ta-IN'>('en-IN');
  const recognitionRef = useRef<any>(null);
  const usedVoiceInputRef = useRef<boolean>(false);

  // Inline Edit & Explicit Confirmation State
  const [isEditingSummary, setIsEditingSummary] = useState(false);
  const [editDesc, setEditDesc] = useState('');
  const [editArea, setEditArea] = useState('');
  const [editStreet, setEditStreet] = useState('');
  const [editLandmark, setEditLandmark] = useState('');
  const [editDuration, setEditDuration] = useState('');
  const [editImpact, setEditImpact] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [citizenConfirmed, setCitizenConfirmed] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => `sub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const syncEditFormFromState = useCallback((state: IntakeExtractedState | null | undefined) => {
    if (!state) return;
    setEditDesc(state.description || '');
    setEditArea(state.location?.area || '');
    setEditStreet(state.location?.street || '');
    setEditLandmark(state.location?.landmark || '');
    setEditDuration(state.duration || '');
    setEditImpact(state.impact || '');
  }, []);

  const syncDraftFromSession = useCallback(
    (sid: string, state: IntakeExtractedState | null, imgs: string[]) => {
      const locAddr =
        state?.location?.addressText ||
        [state?.location?.street, state?.location?.landmark ? `Near ${state.location.landmark}` : null, state?.location?.area]
          .filter(Boolean)
          .join(', ');

      updateDraft({
        intakeSessionId: sid,
        intakeState: state,
        imageUrls: imgs,
        ...(state?.description ? { description: state.description } : {}),
        ...(state?.originalMessages?.length || state?.description
          ? { originalText: state.originalMessages?.join(' | ') || state.description }
          : {}),
        ...(state?.language ? { language: state.language } : {}),
        inputModality: 'chat',
        ...(locAddr || state?.location?.ward || state?.location?.landmark
          ? {
              location: {
                ...draft.location,
                address: locAddr || draft.location.address,
                ward: state?.location?.ward || draft.location.ward,
                landmark: state?.location?.landmark || draft.location.landmark,
                latitude:
                  typeof state?.location?.latitude === 'number'
                    ? state.location.latitude
                    : draft.location.latitude,
                longitude:
                  typeof state?.location?.longitude === 'number'
                    ? state.location.longitude
                    : draft.location.longitude,
              },
            }
          : {}),
      });
    },
    [draft.location, updateDraft]
  );

  const initSession = useCallback(
    async (langPref: IntakeLanguagePref = 'auto', options?: { forceNew?: boolean }) => {
      setIsInitializing(true);
      setErrorMsg(null);
      setCitizenConfirmed(false);
      setIsEditingSummary(false);
      setIdempotencyKey(`sub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

      try {
        const session = await getOrCreateIntakeSession({
          preferredLanguage: langPref,
          candidateSessionId: draft.intakeSessionId || getActiveIntakeSessionId(),
          forceNew: Boolean(options?.forceNew),
        });

        setSessionId(session.sessionId);
        setMessages(session.messages || []);
        setExtractedState(session.extractedState);
        if (session.preferredLanguage) {
          setPreferredLanguage(session.preferredLanguage);
        }
        syncEditFormFromState(session.extractedState);
        syncDraftFromSession(session.sessionId, session.extractedState, imageUrls);
      } catch (err: any) {
        setErrorMsg(err?.message || 'Unable to start conversational intake session. Please try again.');
      } finally {
        setIsInitializing(false);
      }
    },
    [draft.intakeSessionId, imageUrls, isAuthenticated, syncDraftFromSession, syncEditFormFromState, user?.role]
  );

  useEffect(() => {
    if (isAuthenticated && user?.role && user.role !== 'citizen') {
      setIsInitializing(false);
      setErrorMsg('Municipal staff accounts cannot submit citizen complaints.');
      return;
    }
    initSession('auto');
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore cleanup
      }
    };
  }, [isAuthenticated, user?.id, user?.role]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  const handleSend = async (overrideText?: string, explicitModality?: 'text' | 'voice' | 'chip') => {
    const text = (overrideText !== undefined ? overrideText : inputText).trim();
    if (!text || !sessionId || isSending) return;

    const modality: 'text' | 'voice' | 'chip' =
      explicitModality || (overrideText === undefined && usedVoiceInputRef.current ? 'voice' : 'text');

    setErrorMsg(null);
    setLastFailedMessage(null);
    setCitizenConfirmed(false);

    if (overrideText === undefined) {
      setInputText('');
      usedVoiceInputRef.current = false;
    }

    // Optimistic citizen message render
    const tempId = `tmp-${Date.now()}`;
    const optimisticMsg: IntakeChatMessage = {
      id: tempId,
      sender: 'citizen',
      text,
      inputModality: modality,
      attachments: imageUrls,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimisticMsg]);
    setIsSending(true);

    try {
      const turn = await sendIntakeMessage({
        sessionId,
        message: text,
        attachments: imageUrls,
        inputModality: modality,
        preferredLanguage,
      });

      setMessages((prev) => [
        ...prev.filter((m) => m.id !== tempId),
        turn.citizenMessage,
        turn.assistantMessage,
      ]);
      setExtractedState(turn.extractedState);
      syncEditFormFromState(turn.extractedState);
      syncDraftFromSession(sessionId, turn.extractedState, imageUrls);
    } catch (err: any) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setLastFailedMessage(text);
      setErrorMsg(err?.message || 'Failed to analyze message. Please retry.');
    } finally {
      setIsSending(false);
    }
  };

  const handleToggleVoice = () => {
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }

    const SpeechClass = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechClass) {
      setErrorMsg('Voice dictation is not supported in this browser. Please type your message.');
      return;
    }

    try {
      const recognition = new SpeechClass();
      recognition.lang = speechLang;
      recognition.interimResults = true;
      recognition.continuous = false;

      recognition.onresult = (event: any) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript + ' ';
        }
        usedVoiceInputRef.current = true;
        setInputText(transcript.trim());
      };

      recognition.onerror = (ev: any) => {
        setIsListening(false);
        if (ev?.error && ev.error !== 'aborted') {
          setErrorMsg(`Voice recognition note (${ev.error}). You can type or retry speaking.`);
        }
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      setErrorMsg(null);
      setIsListening(true);
      recognition.start();
    } catch {
      setIsListening(false);
      setErrorMsg('Unable to start voice dictation. Please type your message.');
    }
  };

  const handleSaveSummaryEdits = async () => {
    if (!sessionId || !extractedState) return;
    setIsSavingEdit(true);
    setErrorMsg(null);

    try {
      const updated = await updateIntakeSummary(sessionId, {
        description: editDesc,
        location: {
          area: editArea || null,
          street: editStreet || null,
          landmark: editLandmark || null,
          addressText: [editStreet, editLandmark ? `Near ${editLandmark}` : null, editArea].filter(Boolean).join(', ') || null,
        },
        duration: editDuration,
        impact: editImpact,
        preferredLanguage,
      });
      setExtractedState(updated.extractedState);
      syncDraftFromSession(sessionId, updated.extractedState, imageUrls);
      setIsEditingSummary(false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save summary edits.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleToggleMultiIssue = async (issueId: string) => {
    if (!sessionId || !extractedState) return;
    const updatedIssues = extractedState.issues_detected.map((item) =>
      item.id === issueId ? { ...item, selectedForSubmission: !item.selectedForSubmission } : item
    );
    // Require at least 1 selected issue
    if (!updatedIssues.some((i) => i.selectedForSubmission)) return;

    try {
      const res = await updateIntakeSummary(sessionId, { issues_detected: updatedIssues });
      setExtractedState(res.extractedState);
      syncDraftFromSession(sessionId, res.extractedState, imageUrls);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to update issue selection.');
    }
  };

  const handleFinalConfirmSubmit = async () => {
    if (!sessionId || !citizenConfirmed || isSubmitting) return;

    if (!isAuthenticated || user?.role !== 'citizen') {
      syncDraftFromSession(sessionId, extractedState, imageUrls);
      setPendingNavigation(null, 'conversational');
      navigate('/login?returnTo=/register');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      await claimPendingGuestSession();
      const result = await confirmAndSubmitIntake({
        sessionId,
        confirmedByCitizen: true,
        idempotencyKey,
        imageUrls,
      });

      clearStoredIntakeSessions();
      resetDraft();

      const primaryRaw = result.complaints?.[0] || {
        complaintId: result.submittedComplaintIds?.[0] || 'CMP-SUBMITTED',
        description: extractedState?.description || 'Civic complaint',
        category: extractedState?.category || 'Other',
      };

      onComplaintSubmitted(
        mapSubmittedToFrontendComplaint(primaryRaw),
        result.submittedComplaintIds?.length || 1
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to submit grievance. Please retry.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const formatTime = (iso: string) => {
    try {
      return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  const isGuestSession = !isAuthenticated || user?.role !== 'citizen';

  return (
    <div className="space-y-5">
      {/* Guest Preparation Notice Banner */}
      {isGuestSession && (
        <div className="bg-sky-50 border border-sky-200 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-sky-900">
          <span>
            <strong>Guest Intake Mode:</strong> Your conversation is isolated to this browser session. You only need to sign in when submitting the official complaint.
          </span>
          {onSwitchToManual && (
            <button
              type="button"
              onClick={onSwitchToManual}
              className="px-3 py-1 bg-white border border-sky-200 hover:bg-sky-100 text-sky-800 font-bold rounded-xl self-start sm:self-auto cursor-pointer whitespace-nowrap"
            >
              Switch to Manual Form
            </button>
          )}
        </div>
      )}
      {/* Top Intake Banner */}
      <div className="bg-white/95 rounded-3xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-sky-600 to-indigo-700 text-white flex items-center justify-center shadow-md shadow-sky-600/20">
            <Bot className="w-6 h-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                Multilingual Conversational Grievance Assistant
              </h2>
              {extractedState?.language && (
                <span className="px-2 py-0.5 text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200 rounded-md">
                  Detected: {extractedState.language}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Explain your problem naturally in English, தமிழ் (Tamil), or Tanglish.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
            <Languages className="w-3.5 h-3.5 text-slate-500" />
            <select
              aria-label="Preferred Assistant Language"
              value={preferredLanguage}
              onChange={(e) => setPreferredLanguage(e.target.value as IntakeLanguagePref)}
              className="bg-transparent font-semibold text-slate-700 focus:outline-none text-xs"
            >
              <option value="auto">Auto (Match User)</option>
              <option value="English">English</option>
              <option value="Tamil">தமிழ் (Tamil)</option>
              <option value="Tanglish">Tanglish</option>
            </select>
          </div>

          <button
            type="button"
            onClick={() => {
              updateDraft({ intakeSessionId: null, intakeState: null });
              initSession(preferredLanguage, { forceNew: true });
            }}
            disabled={isInitializing || isSubmitting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>New Chat</span>
          </button>
        </div>
      </div>

      {/* Main Split Grid: Chat Interface + Structured Summary Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Chat Conversation Panel */}
        <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 shadow-xs flex flex-col h-[580px] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between text-xs">
            <span className="font-bold text-slate-700 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              Active Intake Conversation
            </span>
            <span className="text-[11px] text-slate-400 font-mono">
              {sessionId || 'Connecting...'}
            </span>
          </div>

          {/* Messages Stream */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-slate-50/40">
            {isInitializing ? (
              <div className="flex items-center justify-center h-full text-xs text-slate-500 gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-sky-600" />
                <span>Initializing multilingual assistant...</span>
              </div>
            ) : (
              messages.map((msg) => {
                const isCitizen = msg.sender === 'citizen';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isCitizen ? 'items-end' : 'items-start'}`}
                  >
                    <div className="flex items-center gap-1.5 mb-1 px-1">
                      {!isCitizen && <Bot className="w-3.5 h-3.5 text-sky-600" />}
                      <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                        {isCitizen ? 'You (Citizen)' : 'Intake Assistant'}
                      </span>
                      {isCitizen && <UserIcon className="w-3 h-3 text-slate-400" />}
                    </div>

                    <div
                      className={`max-w-[88%] rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed ${
                        isCitizen
                          ? 'bg-sky-600 text-white rounded-br-xs shadow-xs'
                          : 'bg-white text-slate-800 border border-slate-200 rounded-bl-xs shadow-xs'
                      }`}
                    >
                      <p className="whitespace-pre-wrap">{msg.text}</p>
                      <div
                        className={`flex items-center justify-between gap-3 mt-1.5 text-[10px] ${
                          isCitizen ? 'text-sky-100' : 'text-slate-400'
                        }`}
                      >
                        <span>{msg.detectedLanguage || ''}</span>
                        <span>{formatTime(msg.timestamp)}</span>
                      </div>
                    </div>

                    {/* Quick Suggestion Chips */}
                    {!isCitizen && msg.suggestedOptions && msg.suggestedOptions.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5 max-w-[92%]">
                        {msg.suggestedOptions.map((opt, idx) => (
                          <button
                            key={idx}
                            type="button"
                            disabled={isSending || isSubmitting}
                            onClick={() => handleSend(opt, 'chip')}
                            className="px-3 py-1.5 bg-white hover:bg-sky-50 border border-sky-200 text-sky-700 text-xs font-semibold rounded-xl shadow-2xs transition cursor-pointer disabled:opacity-50"
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {isSending && (
              <div className="flex items-center gap-2 text-xs text-slate-500 bg-white border border-slate-200 px-3.5 py-2.5 rounded-2xl w-fit shadow-2xs">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-600" />
                <span>Understanding details & checking context...</span>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Error & Retry Banner */}
          {errorMsg && (
            <div className="px-4 py-2 bg-rose-50 border-t border-rose-200 flex items-center justify-between gap-2 text-xs text-rose-800">
              <div className="flex items-center gap-2 truncate">
                <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                <span className="truncate">{errorMsg}</span>
              </div>
              {lastFailedMessage && (
                <button
                  type="button"
                  onClick={() => handleSend(lastFailedMessage, 'text')}
                  className="px-2.5 py-1 bg-rose-600 text-white font-bold rounded-lg text-[11px] hover:bg-rose-700"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {/* Expandable Photo Attachment Drawer */}
          {showAttachmentDrawer && (
            <div className="p-3 border-t border-slate-200 bg-slate-50 max-h-60 overflow-y-auto">
              <ImageUploader
                imageUrls={imageUrls}
                onImagesChange={(urls) => {
                  setImageUrls(urls);
                  updateDraft({ imageUrls: urls });
                }}
              />
            </div>
          )}

          {/* Chat Input Composer */}
          <div className="p-3 bg-white border-t border-slate-200 space-y-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                title="Attach supporting photos"
                onClick={() => setShowAttachmentDrawer((p) => !p)}
                className={`p-2.5 rounded-xl border text-xs font-bold transition cursor-pointer relative ${
                  imageUrls.length > 0
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <ImageIcon className="w-4 h-4" />
                {imageUrls.length > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-emerald-600 text-white text-[10px] flex items-center justify-center">
                    {imageUrls.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                title={isListening ? 'Stop voice dictation' : `Speak (${speechLang})`}
                onClick={handleToggleVoice}
                className={`p-2.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  isListening
                    ? 'bg-rose-600 border-rose-600 text-white animate-pulse'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              <button
                type="button"
                title="Switch speech dictation language"
                onClick={() => setSpeechLang((prev) => (prev === 'en-IN' ? 'ta-IN' : 'en-IN'))}
                className="px-2 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[10px] font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                {speechLang === 'en-IN' ? 'EN Mic' : 'தமிழ் Mic'}
              </button>

              <input
                type="text"
                value={inputText}
                onChange={(e) => {
                  if (!e.target.value.trim()) {
                    usedVoiceInputRef.current = false;
                  }
                  setInputText(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="Type or speak in English, தமிழ், or Tanglish..."
                disabled={isInitializing || isSending || isSubmitting}
                className="flex-1 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500"
              />

              <button
                type="button"
                onClick={() => handleSend()}
                disabled={!inputText.trim() || isInitializing || isSending || isSubmitting}
                className="p-2.5 bg-sky-600 hover:bg-sky-700 disabled:bg-slate-200 text-white disabled:text-slate-400 rounded-xl transition shadow-xs cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Right: Structured Complaint Summary, Edit & Citizen Confirmation */}
        <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 shadow-xs p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-black text-slate-900">Structured Complaint Summary</h3>
              <p className="text-[11px] text-slate-500">
                Verified facts & detected details before filing
              </p>
            </div>

            {extractedState?.description && !isEditingSummary && (
              <button
                type="button"
                onClick={() => {
                  syncEditFormFromState(extractedState);
                  setIsEditingSummary(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 text-xs font-bold rounded-xl transition cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
            )}
          </div>

          {!extractedState || (!extractedState.description && !extractedState.issue) ? (
            <div className="py-10 text-center space-y-2 text-xs text-slate-500">
              <Bot className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="font-semibold text-slate-600">No complaint details captured yet</p>
              <p className="text-[11px] text-slate-400 max-w-xs mx-auto">
                Tell the assistant about your civic problem in the chat. Extracted category hints, location, and summary will appear here live.
              </p>
            </div>
          ) : isEditingSummary ? (
            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Summary Description</label>
                <textarea
                  rows={3}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Area / Locality</label>
                  <input
                    type="text"
                    value={editArea}
                    onChange={(e) => setEditArea(e.target.value)}
                    placeholder="e.g. Moulivakkam"
                    className="w-full p-2 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Street / Road</label>
                  <input
                    type="text"
                    value={editStreet}
                    onChange={(e) => setEditStreet(e.target.value)}
                    placeholder="e.g. Main Road"
                    className="w-full p-2 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Nearby Landmark</label>
                  <input
                    type="text"
                    value={editLandmark}
                    onChange={(e) => setEditLandmark(e.target.value)}
                    placeholder="e.g. Bus Stop"
                    className="w-full p-2 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Duration</label>
                  <input
                    type="text"
                    value={editDuration}
                    onChange={(e) => setEditDuration(e.target.value)}
                    placeholder="e.g. Since yesterday"
                    className="w-full p-2 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Impact</label>
                <input
                  type="text"
                  value={editImpact}
                  onChange={(e) => setEditImpact(e.target.value)}
                  placeholder="e.g. Pedestrian movement affected"
                  className="w-full p-2 border border-slate-200 rounded-xl"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsEditingSummary(false)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveSummaryEdits}
                  disabled={isSavingEdit}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{isSavingEdit ? 'Saving...' : 'Save Corrections'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              {/* Confirmed Issue & Category Hint */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Issue & Category Hint
                  </span>
                  {extractedState.category && (
                    <span className="px-2 py-0.5 bg-sky-600 text-white font-bold rounded-full text-[10px]">
                      {extractedState.category}
                    </span>
                  )}
                </div>
                <p className="font-bold text-slate-800">
                  {extractedState.issue || 'Pending identification'}
                </p>
                {extractedState.inferred_fields?.suggestedDepartment && (
                  <p className="text-[11px] text-slate-500">
                    Suggested Dept (verified on submit):{' '}
                    <span className="font-semibold text-slate-700">
                      {extractedState.inferred_fields.suggestedDepartment}
                    </span>
                  </p>
                )}
              </div>

              {/* Multiple Unrelated Issues Notice */}
              {extractedState.multiple_issues_detected && extractedState.issues_detected.length >= 2 && (
                <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-2xl space-y-2">
                  <div className="flex items-center gap-1.5 font-bold text-indigo-900">
                    <Layers className="w-4 h-4 text-indigo-600" />
                    <span>Multiple Issues Detected ({extractedState.issues_detected.length})</span>
                  </div>
                  <p className="text-[11px] text-indigo-800">
                    Unrelated civic issues will be registered separately so each department handles its task independently:
                  </p>
                  <div className="space-y-1.5">
                    {extractedState.issues_detected.map((item) => (
                      <label
                        key={item.id}
                        className="flex items-start gap-2 p-2 bg-white border border-indigo-100 rounded-xl cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={item.selectedForSubmission}
                          onChange={() => handleToggleMultiIssue(item.id)}
                          className="mt-0.5 rounded text-indigo-600"
                        />
                        <div className="text-[11px]">
                          <span className="font-bold text-slate-800">{item.issue}</span>
                          <span className="text-slate-500 block">
                            {item.category} → {item.suggestedDepartment}
                          </span>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* Synthesized Description */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Complaint Summary
                </span>
                <p className="text-slate-800 leading-relaxed bg-white p-2.5 rounded-xl border border-slate-200/70">
                  {extractedState.description}
                </p>
              </div>

              {/* Location & Duration */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-sky-600" />
                      Location
                    </span>
                    {extractedState.location?.exact_location_known === false && (
                      <span className="text-[9px] px-1.5 py-0.5 bg-amber-100 text-amber-800 font-bold rounded">
                        Approx.
                      </span>
                    )}
                  </div>
                  <p className="font-semibold text-slate-800 text-[11px]">
                    {extractedState.location?.addressText ||
                      extractedState.location?.landmark ||
                      extractedState.location?.area ||
                      'Not specified yet'}
                  </p>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-sky-600" />
                    Duration
                  </span>
                  <p className="font-semibold text-slate-800 text-[11px]">
                    {extractedState.duration ||
                      (extractedState.unknown_information?.includes('Duration / start time')
                        ? 'Unknown (citizen unsure)'
                        : 'Not specified')}
                  </p>
                </div>
              </div>

              {/* Impact & Severity */}
              {(extractedState.impact || extractedState.severity_indicators?.length > 0) && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Impact & Safety Indicators
                  </span>
                  {extractedState.impact && (
                    <p className="text-[11px] font-semibold text-slate-700">{extractedState.impact}</p>
                  )}
                  {extractedState.severity_indicators?.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {extractedState.severity_indicators.map((sev, i) => (
                        <span
                          key={i}
                          className="px-2 py-0.5 bg-amber-50 border border-amber-200 text-amber-800 rounded text-[10px] font-semibold"
                        >
                          {sev}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Missing vs Explicitly Unknown Info */}
              {(extractedState.unknown_information?.length > 0 ||
                extractedState.missing_information?.length > 0) && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-1.5 text-[11px]">
                  {extractedState.unknown_information?.length > 0 && (
                    <div className="flex items-start gap-1.5 text-slate-600">
                      <HelpCircle className="w-3.5 h-3.5 text-slate-400 flex-shrink-0 mt-0.5" />
                      <span>
                        <strong>Marked Unknown:</strong> {extractedState.unknown_information.join(', ')}
                      </span>
                    </div>
                  )}
                  {extractedState.missing_information?.length > 0 && (
                    <div className="flex items-start gap-1.5 text-amber-800">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 flex-shrink-0 mt-0.5" />
                      <span>
                        <strong>Needs Clarification:</strong> {extractedState.missing_information.join(', ')}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Explicit Confirmation & Actions */}
              <div className="pt-2 border-t border-slate-100 space-y-3">
                <label className="flex items-start gap-2 text-[11px] text-slate-700 bg-emerald-50/60 border border-emerald-200/80 p-2.5 rounded-xl cursor-pointer">
                  <input
                    type="checkbox"
                    checked={citizenConfirmed}
                    onChange={(e) => setCitizenConfirmed(e.target.checked)}
                    className="mt-0.5 rounded text-emerald-600"
                  />
                  <span>
                    I confirm these extracted details represent my actual complaint and authorize municipal registration.
                  </span>
                </label>

                <button
                  type="button"
                  disabled={!citizenConfirmed || isSubmitting || !extractedState.description}
                  onClick={handleFinalConfirmSubmit}
                  className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold text-xs sm:text-sm rounded-2xl flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20 transition cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Registering Official Grievance...</span>
                    </>
                  ) : (
                    <>
                      {isGuestSession ? <LogIn className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
                      <span>
                        {isGuestSession
                          ? 'Sign In & Submit Complaint'
                          : extractedState.multiple_issues_detected
                          ? 'Confirm & Register Issues'
                          : 'Confirm & Submit Complaint'}
                      </span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onTransferToManualWizard(extractedState, imageUrls, sessionId)}
                  className="w-full py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <span>Pin Exact Map Coordinates / Continue in Manual Form</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
