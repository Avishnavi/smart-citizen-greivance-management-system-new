import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type {
  Complaint,
  LocationCoords,
  AIAnalysisResult,
  CitizenFeedback,
  ComplaintCategory,
  Department,
  ComplaintPriority,
} from '../types';
import {
  fetchAllComplaints,
  createNewComplaint,
  submitCitizenFeedback,
  upvoteOrAddReportToExisting,
  fetchPreviewAnalysis,
  updateComplaintApi,
} from '../services/complaintService';
import { useNotifications } from './NotificationContext';
import { useAuth } from './AuthContext';
import { INITIAL_COMPLAINTS } from '../mock/complaints';
import {
  claimPendingGuestSession,
  clearStoredIntakeSessions,
  EXPLICIT_LOGOUT_EVENT,
  type IntakeExtractedState,
} from '../services/intakeService';

export const DRAFT_STORAGE_KEY = 'smart_city_pending_complaint_draft_v1';

export interface ComplaintDraft {
  description: string;
  originalText?: string;
  language?: string;
  inputModality?: 'text' | 'voice' | 'chat';
  intakeSessionId?: string | null;
  intakeState?: IntakeExtractedState | null;
  voiceUrl?: string;
  voiceBlob?: Blob | string;
  voiceDuration?: number;
  imageUrls: string[];
  location: LocationCoords;
  aiAnalysis: AIAnalysisResult | null;
  selectedCategory?: ComplaintCategory;
  selectedDepartment?: Department;
  selectedPriority?: ComplaintPriority;
  duplicateResolution?: 'view' | 'upvote' | 'submit_new';
}

const DEFAULT_LOCATION: LocationCoords = {
  latitude: 13.085,
  longitude: 80.2101,
  address: '2nd Avenue, Anna Nagar Roundtana, Chennai',
  ward: 'Ward 102',
  zone: 'Zone 8 (Anna Nagar)',
  landmark: 'Anna Nagar Roundtana',
};

const INITIAL_DRAFT: ComplaintDraft = {
  description: '',
  imageUrls: [],
  location: DEFAULT_LOCATION,
  aiAnalysis: null,
};

interface PersistedDraftEnvelope {
  draft: Omit<ComplaintDraft, 'voiceBlob'>;
  pendingStep?: number | null;
  pendingMode?: 'conversational' | 'manual' | null;
}

function loadPersistedEnvelope(): PersistedDraftEnvelope | null {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.draft && typeof parsed.draft === 'object') {
      return {
        draft: {
          ...INITIAL_DRAFT,
          ...parsed.draft,
          location: { ...DEFAULT_LOCATION, ...(parsed.draft.location || {}) },
          imageUrls: Array.isArray(parsed.draft.imageUrls) ? parsed.draft.imageUrls : [],
        },
        pendingStep: typeof parsed.pendingStep === 'number' ? parsed.pendingStep : null,
        pendingMode:
          parsed.pendingMode === 'conversational' || parsed.pendingMode === 'manual'
            ? parsed.pendingMode
            : null,
      };
    }
  } catch {
    // ignore corrupt draft cache
  }
  return null;
}

function savePersistedEnvelope(
  draftObj: ComplaintDraft,
  pendingStep: number | null,
  pendingMode: 'conversational' | 'manual' | null
) {
  try {
    const { voiceBlob: _omitBlob, ...serializableDraft } = draftObj;
    const hasContent =
      Boolean(serializableDraft.description?.trim()) ||
      Boolean(serializableDraft.originalText?.trim()) ||
      serializableDraft.imageUrls.length > 0 ||
      Boolean(serializableDraft.intakeSessionId) ||
      Boolean(pendingStep);

    if (!hasContent) {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
      return;
    }

    localStorage.setItem(
      DRAFT_STORAGE_KEY,
      JSON.stringify({ draft: serializableDraft, pendingStep, pendingMode })
    );
  } catch {
    // ignore storage quota errors
  }
}

interface ComplaintContextType {
  complaints: Complaint[];
  draft: ComplaintDraft;
  isLoading: boolean;
  isAnalyzing: boolean;
  analysisError: string | null;
  isSubmitting: boolean;
  pendingStep: number | null;
  pendingMode: 'conversational' | 'manual' | null;
  setPendingNavigation: (step: number | null, mode?: 'conversational' | 'manual' | null) => void;
  updateDraft: (updates: Partial<ComplaintDraft>) => void;
  resetDraft: () => void;
  analyzeDraftAI: () => Promise<AIAnalysisResult | null>;
  submitDraftComplaint: () => Promise<Complaint>;
  addFeedbackToComplaint: (id: string, feedback: CitizenFeedback) => Promise<Complaint>;
  upvoteExistingComplaint: (existingId: string) => Promise<Complaint>;
  refreshComplaints: () => Promise<void>;
  resetAllToDefault: () => void;
  adminUpdateComplaint: (id: string, updates: Partial<Complaint>) => void;
  officerUpdateComplaint: (id: string, updates: Partial<Complaint>) => void;
  adminReassignComplaint: (id: string, department: Department, officerName?: string, notes?: string) => void;
  adminEscalateComplaint: (id: string, reason: string, priorityScoreBoost?: number) => void;
  adminSendNotice: (id: string, message: string) => void;
}

const ComplaintContext = createContext<ComplaintContextType | undefined>(undefined);

export const ComplaintProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialEnvelope = React.useMemo(() => loadPersistedEnvelope(), []);
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [draft, setDraft] = useState<ComplaintDraft>(initialEnvelope?.draft || INITIAL_DRAFT);
  const [pendingStep, setPendingStep] = useState<number | null>(initialEnvelope?.pendingStep ?? null);
  const [pendingMode, setPendingMode] = useState<'conversational' | 'manual' | null>(
    initialEnvelope?.pendingMode ?? null
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { addNotification } = useNotifications();
  const { profile, user } = useAuth();

  const refreshComplaints = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await fetchAllComplaints();
      setComplaints(data);
    } catch (err) {
      console.warn('Failed to refresh complaints from server:', err);
      setComplaints([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshComplaints();
  }, [refreshComplaints, user?.id]);

  // Automatically claim any active guest intake session once citizen logs in
  useEffect(() => {
    if (user?.role !== 'citizen') return;
    let active = true;
    claimPendingGuestSession().then((claimed) => {
      if (!active || !claimed) return;
      setDraft((prev) => {
        const next: ComplaintDraft = {
          ...prev,
          intakeSessionId: claimed.sessionId,
          intakeState: claimed.extractedState || prev.intakeState,
          language: claimed.extractedState?.language || prev.language,
          description: prev.description || claimed.extractedState?.description || '',
          originalText:
            prev.originalText ||
            claimed.extractedState?.originalMessages?.join(' | ') ||
            claimed.extractedState?.description ||
            '',
        };
        savePersistedEnvelope(next, pendingStep, pendingMode);
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, [user?.id, user?.role]);

  const updateDraft = (updates: Partial<ComplaintDraft>) => {
    setDraft((prev) => {
      const next = { ...prev, ...updates };
      savePersistedEnvelope(next, pendingStep, pendingMode);
      return next;
    });
  };

  const setPendingNavigation = (step: number | null, mode: 'conversational' | 'manual' | null = null) => {
    setPendingStep(step);
    setPendingMode(mode);
    savePersistedEnvelope(draft, step, mode);
  };

  const resetDraft = () => {
    const clean = {
      ...INITIAL_DRAFT,
      location: DEFAULT_LOCATION,
    };
    setDraft(clean);
    setPendingStep(null);
    setPendingMode(null);
    setAnalysisError(null);
    localStorage.removeItem(DRAFT_STORAGE_KEY);
    clearStoredIntakeSessions();
  };

  // Clear in-memory & localStorage draft cleanly only upon explicit user logout
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleExplicitLogout = () => {
      resetDraft();
    };
    window.addEventListener(EXPLICIT_LOGOUT_EVENT, handleExplicitLogout);
    return () => {
      window.removeEventListener(EXPLICIT_LOGOUT_EVENT, handleExplicitLogout);
    };
  }, []);

  const analyzeDraftAI = async (): Promise<AIAnalysisResult | null> => {
    if (!draft.description && !draft.originalText && !draft.voiceBlob && draft.imageUrls.length === 0) {
      return null;
    }

    setIsAnalyzing(true);
    setAnalysisError(null);
    try {
      const textToAnalyze =
        draft.description ||
        draft.originalText ||
        'Civic issue reported with audio recording and photographic evidence.';

      const result = await fetchPreviewAnalysis(
        textToAnalyze,
        draft.location,
        draft.imageUrls,
        Boolean(draft.voiceBlob),
        {
          originalText: draft.originalText || textToAnalyze,
          inputModality: draft.inputModality || (draft.voiceBlob ? 'voice' : 'text'),
          language: draft.language || 'auto',
          intakeState: draft.intakeState || null,
        }
      );

      updateDraft({
        aiAnalysis: result,
        language: (result as any)?.understanding?.language || draft.language,
        selectedCategory: result.classification.category,
        selectedDepartment: result.classification.department,
        selectedPriority: result.priority.priority,
      });

      return result;
    } catch (e: any) {
      console.error('AI Analysis failed:', e);
      setAnalysisError(
        e?.message || 'Unable to reach AI analysis backend. Your draft details are preserved — please retry.'
      );
      return null;
    } finally {
      setIsAnalyzing(false);
    }
  };

  const submitDraftComplaint = async (): Promise<Complaint> => {
    setIsSubmitting(true);
    try {
      const category =
        draft.selectedCategory || draft.aiAnalysis?.classification.category || 'Other';
      const department =
        draft.selectedDepartment || draft.aiAnalysis?.classification.department || 'Public Health & Sanitation';
      const priority =
        draft.selectedPriority || draft.aiAnalysis?.priority.priority || 'Medium';

      const duplicateStatus =
        draft.aiAnalysis?.duplicate.isDuplicate && draft.duplicateResolution === 'submit_new'
          ? 'confirmed_new'
          : draft.aiAnalysis?.duplicate.isDuplicate
          ? 'possible_duplicate'
          : 'none';

      const claimedSession = await claimPendingGuestSession();

      const newComplaint = await createNewComplaint({
        userId: profile.id,
        citizenId: profile.id,
        description: draft.description || 'Civic grievance registered by citizen.',
        originalText: draft.originalText || draft.description,
        language: draft.language || draft.intakeState?.language || 'auto',
        inputModality: draft.inputModality || (draft.voiceBlob ? 'voice' : 'text'),
        intakeSessionId: claimedSession?.sessionId || draft.intakeSessionId || undefined,
        intakeState: claimedSession?.extractedState || draft.intakeState || undefined,
        voiceUrl: draft.voiceUrl,
        voiceDuration: draft.voiceDuration,
        hasVoice: Boolean(draft.voiceBlob),
        imageUrls: draft.imageUrls,
        category,
        department,
        location: draft.location,
        duplicateStatus,
        similarComplaintId: draft.aiAnalysis?.duplicate.similarComplaintId,
        similarityScore: draft.aiAnalysis?.duplicate.similarityScore,
        priority,
        priorityScore: draft.aiAnalysis?.priority.score,
        priorityFactors: draft.aiAnalysis?.priority.factors,
      });

      // Clear persisted pending draft only after confirmed backend registration
      localStorage.removeItem(DRAFT_STORAGE_KEY);
      clearStoredIntakeSessions();
      setPendingStep(null);
      setPendingMode(null);

      // Immediately append new complaint to state so it is visible across the app
      setComplaints((prev) => [newComplaint, ...prev.filter((c) => c.id !== newComplaint.id)]);

      // Refresh complaints in the background
      refreshComplaints().catch((err) => console.warn('Background refresh error:', err));

      addNotification({
        complaintId: newComplaint.id,
        title: `Complaint Registered: ${newComplaint.id}`,
        message: `Your complaint for ${category} has been logged and assigned to ${department}.`,
        type: 'status_change',
      });

      return newComplaint;
    } finally {
      setIsSubmitting(false);
    }
  };

  const addFeedbackToComplaint = async (
    id: string,
    feedback: CitizenFeedback
  ): Promise<Complaint> => {
    const updated = await submitCitizenFeedback(id, feedback);
    await refreshComplaints();
    return updated;
  };

  const upvoteExistingComplaint = async (existingId: string): Promise<Complaint> => {
    const updated = await upvoteOrAddReportToExisting(existingId, draft.description);
    await refreshComplaints();
    addNotification({
      complaintId: existingId,
      title: `Report Linked to ${existingId}`,
      message: `Your details have been attached to active complaint ${existingId}. Priority elevated.`,
      type: 'status_change',
    });
    return updated;
  };

  const resetAllToDefault = () => {
    refreshComplaints();
    resetDraft();
  };

  // Department Officer resolution and field update handler
  const officerUpdateComplaint = (id: string, updates: Partial<Complaint>) => {
    updateComplaintApi(id, updates).catch((err) =>
      console.warn(`Backend update for complaint ${id} failed:`, err)
    );

    setComplaints((prev) =>
      prev.map((c) => {
        if (c.id === id) {
          const now = new Date().toISOString();
          const newTimeline = [...(c.timeline || [])];
          if (updates.status && updates.status !== c.status) {
            const isResolved = updates.status === 'Resolved';
            newTimeline.push({
              id: `t-${Date.now()}-status`,
              step: newTimeline.length + 1,
              title: isResolved ? 'Field Work Completed & Resolved' : `Status Updated to ${updates.status}`,
              description:
                isResolved && updates.resolution?.resolutionNotes
                  ? `${updates.resolution.resolutionNotes}${updates.resolution.proofImageUrl ? ' [Photo Proof Attached]' : ''}`
                  : `Field status changed to ${updates.status}.`,
              timestamp: now,
              completed: true,
              current: true,
              officerName: updates.resolution?.officerName || c.assignedOfficer || 'Department Field Officer',
            });
          }
          return {
            ...c,
            ...updates,
            resolution: updates.resolution ? { ...(c.resolution || {}), ...updates.resolution } : (updates.status === 'Resolved' ? c.resolution : updates.resolution),
            updatedAt: now,
            timeline: newTimeline,
          };
        }
        return c;
      })
    );
    addNotification({
      title: 'Field Update Recorded',
      message: `Complaint ${id} was updated by field officer.`,
      type: 'status_change',
      complaintId: id,
    });
  };

  // Admin Municipal Triage / Assignment / General Update
  const adminUpdateComplaint = (id: string, updates: Partial<Complaint>) => {
    updateComplaintApi(id, updates).catch((err) =>
      console.warn(`Backend admin update for ${id} failed:`, err)
    );

    setComplaints((prev) =>
      prev.map((c) => {
        if (c.id === id) {
          const now = new Date().toISOString();
          const newTimeline = [...(c.timeline || [])];
          if (updates.status && updates.status !== c.status) {
            const isResolved = updates.status === 'Resolved';
            newTimeline.push({
              id: `t-${Date.now()}-admin-status`,
              step: newTimeline.length + 1,
              title: isResolved ? 'Grievance Resolved & Audited' : `Status: ${updates.status}`,
              description: `Administrative status change recorded.`,
              timestamp: now,
              completed: true,
              current: true,
              officerName: 'Municipal Admin Command',
            });
          }
          if (updates.department && updates.department !== c.department) {
            newTimeline.push({
              id: `t-${Date.now()}-admin-dept`,
              step: newTimeline.length + 1,
              title: `Department Reassigned`,
              description: `Admin reassigned from ${c.department} to ${updates.department}.`,
              timestamp: now,
              completed: true,
              current: true,
              officerName: 'Municipal Admin Command',
              department: updates.department,
            });
          }
          return {
            ...c,
            ...updates,
            updatedAt: now,
            timeline: newTimeline,
          };
        }
        return c;
      })
    );
  };

  // Admin Specific: Reassign Department and Officer
  const adminReassignComplaint = (
    id: string,
    department: Department,
    officerName?: string,
    notes?: string
  ) => {
    updateComplaintApi(id, {
      department,
      assignedOfficer: officerName,
      adminNotes: notes,
    }).catch((err) => console.warn(`Backend reassign for ${id} failed:`, err));

    setComplaints((prev) =>
      prev.map((c) => {
        if (c.id === id) {
          const now = new Date().toISOString();
          const newTimeline = [...(c.timeline || [])];
          newTimeline.push({
            id: `t-${Date.now()}-reassign`,
            step: newTimeline.length + 1,
            title: `Admin Reassigned: ${department}`,
            description: notes || `Reassigned to ${department}${officerName ? ` (Assigned to: ${officerName})` : ''} by Municipal Admin.`,
            timestamp: now,
            completed: true,
            current: true,
            officerName: 'Municipal Admin Command',
            department,
          });

          return {
            ...c,
            department,
            assignedOfficer: officerName || c.assignedOfficer,
            adminNotes: notes || c.adminNotes,
            updatedAt: now,
            timeline: newTimeline,
          };
        }
        return c;
      })
    );

    addNotification({
      title: 'Administrative Reassignment',
      message: `Complaint ${id} reassigned to ${department}.`,
      type: 'assigned',
      complaintId: id,
    });
  };

  // Admin Specific: Escalate Delayed or High Priority Complaint
  const adminEscalateComplaint = (
    id: string,
    reason: string,
    priorityScoreBoost = 15
  ) => {
    setComplaints((prev) =>
      prev.map((c) => {
        if (c.id === id) {
          const now = new Date().toISOString();
          const newTimeline = [...(c.timeline || [])];
          newTimeline.push({
            id: `t-${Date.now()}-escalate`,
            step: newTimeline.length + 1,
            title: '⚠️ Administratively Escalated',
            description: `Escalation Reason: ${reason}. Executive attention flagged.`,
            timestamp: now,
            completed: true,
            current: true,
            officerName: 'Municipal Admin Command',
          });

          const newScore = Math.min(100, (c.priorityScore || 70) + priorityScoreBoost);
          return {
            ...c,
            escalated: true,
            escalatedAt: now,
            escalationReason: reason,
            priority: 'High',
            priorityScore: newScore,
            priorityFactors: Array.from(
              new Set([...(c.priorityFactors || []), `Admin Escalation: ${reason}`])
            ),
            updatedAt: now,
            timeline: newTimeline,
          };
        }
        return c;
      })
    );

    addNotification({
      title: '🚨 Complaint Escalated',
      message: `Complaint ${id} was flagged as HIGH PRIORITY by Municipal Command.`,
      type: 'status_change',
      complaintId: id,
    });
  };

  // Admin Specific: Send Administrative Direct Notice
  const adminSendNotice = (id: string, message: string) => {
    setComplaints((prev) =>
      prev.map((c) => {
        if (c.id === id) {
          const now = new Date().toISOString();
          const newTimeline = [...(c.timeline || [])];
          newTimeline.push({
            id: `t-${Date.now()}-notice`,
            step: newTimeline.length + 1,
            title: '📢 Administrative Dispatch Notice',
            description: message,
            timestamp: now,
            completed: true,
            current: true,
            officerName: 'Municipal Admin Command',
          });

          return {
            ...c,
            updatedAt: now,
            timeline: newTimeline,
          };
        }
        return c;
      })
    );

    addNotification({
      title: 'Administrative Notice Issued',
      message: `Notice dispatched for ${id}: "${message.slice(0, 40)}..."`,
      type: 'reminder',
      complaintId: id,
    });
  };

  return (
    <ComplaintContext.Provider
      value={{
        complaints,
        draft,
        isLoading,
        isAnalyzing,
        analysisError,
        isSubmitting,
        pendingStep,
        pendingMode,
        setPendingNavigation,
        updateDraft,
        resetDraft,
        analyzeDraftAI,
        submitDraftComplaint,
        addFeedbackToComplaint,
        upvoteExistingComplaint,
        refreshComplaints,
        resetAllToDefault,
        adminUpdateComplaint,
        officerUpdateComplaint,
        adminReassignComplaint,
        adminEscalateComplaint,
        adminSendNotice,
      }}
    >
      {children}
    </ComplaintContext.Provider>
  );
};

export const useComplaints = (): ComplaintContextType => {
  const context = useContext(ComplaintContext);
  if (!context) {
    return {
      complaints: INITIAL_COMPLAINTS,
      draft: INITIAL_DRAFT,
      isLoading: false,
      isAnalyzing: false,
      analysisError: null,
      isSubmitting: false,
      pendingStep: null,
      pendingMode: null,
      setPendingNavigation: () => {},
      updateDraft: () => {},
      resetDraft: () => {},
      analyzeDraftAI: async () => null,
      submitDraftComplaint: async () => (INITIAL_COMPLAINTS[0] || ({ id: 'CMP-2026-001245' } as any)),
      addFeedbackToComplaint: async () => (INITIAL_COMPLAINTS[0] || ({ id: 'CMP-2026-001245' } as any)),
      upvoteExistingComplaint: async () => (INITIAL_COMPLAINTS[0] || ({ id: 'CMP-2026-001245' } as any)),
      refreshComplaints: async () => {},
      resetAllToDefault: () => {},
      adminUpdateComplaint: () => {},
      officerUpdateComplaint: () => {},
      adminReassignComplaint: () => {},
      adminEscalateComplaint: () => {},
      adminSendNotice: () => {},
    };
  }
  return context;
};
