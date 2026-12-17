import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, ClipboardList, CheckCircle2, AlertCircle } from 'lucide-react';
import { useComplaints } from '../context/ComplaintContext';
import { useAuth } from '../context/AuthContext';
import { MultiStepProgressBar } from '../components/complaint/MultiStepProgressBar';
import { Step1InputMethod } from '../components/complaint/Step1InputMethod';
import { Step2LocationPicker } from '../components/complaint/Step2LocationPicker';
import { Step3AIAnalysis } from '../components/complaint/Step3AIAnalysis';
import { Step4ReviewConfirm } from '../components/complaint/Step4ReviewConfirm';
import { Step5Success } from '../components/complaint/Step5Success';
import { ConversationalIntakeAssistant } from '../components/complaint/ConversationalIntakeAssistant';
import type { IntakeExtractedState } from '../services/intakeService';
import type { Complaint } from '../types';

export const RegisterComplaint: React.FC = () => {
  const { isAuthenticated, user } = useAuth();
  const navigate = useNavigate();
  const {
    draft,
    pendingStep,
    pendingMode,
    setPendingNavigation,
    updateDraft,
    submitDraftComplaint,
    resetDraft,
    refreshComplaints,
  } = useComplaints();

  const [intakeMode, setIntakeMode] = useState<'conversational' | 'manual'>(() => {
    if (pendingMode) return pendingMode;
    if ((draft.description || draft.originalText) && draft.inputModality !== 'chat') return 'manual';
    return 'conversational';
  });
  const [currentStep, setCurrentStep] = useState<number>(() => pendingStep || 1);
  const [submittedComplaint, setSubmittedComplaint] = useState<Complaint | null>(null);
  const [multiSubmittedCount, setMultiSubmittedCount] = useState<number>(1);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Restore saved step/mode when returning from /login
  useEffect(() => {
    if (pendingStep && currentStep !== pendingStep) {
      setIntakeMode(pendingMode || 'manual');
      setCurrentStep(pendingStep);
    } else if (pendingMode && intakeMode !== pendingMode) {
      setIntakeMode(pendingMode);
    }
  }, [pendingStep, pendingMode]);

  const handleStep1Next = () => {
    setSubmitError(null);
    setPendingNavigation(2, 'manual');
    setCurrentStep(2);
  };
  const handleStep2Next = () => {
    setSubmitError(null);
    setPendingNavigation(3, 'manual');
    setCurrentStep(3);
  };
  const handleStep2Back = () => {
    setPendingNavigation(1, 'manual');
    setCurrentStep(1);
  };
  const handleStep3Next = () => {
    setPendingNavigation(4, 'manual');
    setCurrentStep(4);
  };
  const handleStep3Back = () => {
    setPendingNavigation(2, 'manual');
    setCurrentStep(2);
  };

  const handleStep4Edit = (targetStep: number) => {
    setPendingNavigation(targetStep, 'manual');
    setCurrentStep(targetStep);
  };

  const handleStep4Submit = async () => {
    setSubmitError(null);

    // Require authenticated citizen before final submission; preserve draft across redirect
    if (!isAuthenticated || !user || user.role !== 'citizen') {
      setPendingNavigation(4, 'manual');
      navigate('/login?returnTo=/register');
      return;
    }

    try {
      const created = await submitDraftComplaint();
      setSubmittedComplaint(created);
      setMultiSubmittedCount(1);
      setCurrentStep(5);
    } catch (e: any) {
      console.error('Submission failed:', e);
      setSubmitError(
        e?.message || 'Could not submit your complaint right now. Your draft has been preserved.'
      );
    }
  };

  const handleConversationalSubmitted = (primaryComplaint: Complaint, allCreatedCount: number) => {
    setSubmittedComplaint(primaryComplaint);
    setMultiSubmittedCount(allCreatedCount);
    refreshComplaints().catch((err) => console.warn('Refresh after intake submit failed:', err));
    setCurrentStep(5);
  };

  const handleTransferToManualWizard = (
    state: IntakeExtractedState,
    imageUrls: string[],
    sessionId?: string | null
  ) => {
    const locAddr =
      state.location?.addressText ||
      [state.location?.street, state.location?.landmark, state.location?.area].filter(Boolean).join(', ');
    updateDraft({
      description: state.description || state.originalMessages?.join(' | ') || '',
      originalText: state.originalMessages?.join(' | ') || state.description || '',
      language: state.language,
      inputModality: 'chat',
      intakeSessionId: sessionId || draft.intakeSessionId || null,
      intakeState: state,
      imageUrls: imageUrls.length > 0 ? imageUrls : draft.imageUrls,
      location: {
        ...draft.location,
        address: locAddr || draft.location.address,
        ward: state.location?.ward || draft.location.ward,
        landmark: state.location?.landmark || draft.location.landmark,
        latitude: typeof state.location?.latitude === 'number' ? state.location.latitude : draft.location.latitude,
        longitude: typeof state.location?.longitude === 'number' ? state.location.longitude : draft.location.longitude,
      },
    });
    setPendingNavigation(2, 'manual');
    setIntakeMode('manual');
    setCurrentStep(2);
  };

  const handleResetWizard = () => {
    resetDraft();
    setSubmittedComplaint(null);
    setMultiSubmittedCount(1);
    setSubmitError(null);
    setCurrentStep(1);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-in fade-in duration-200">
      {/* Mode Selector (hidden on final success confirmation) */}
      {currentStep !== 5 && (
        <div className="bg-white/95 border border-slate-200/80 rounded-2xl p-1.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 shadow-2xs">
          <div className="flex flex-1 gap-1.5">
            <button
              type="button"
              onClick={() => {
                setIntakeMode('conversational');
                setPendingNavigation(null, 'conversational');
              }}
              className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold transition cursor-pointer ${
                intakeMode === 'conversational'
                  ? 'bg-gradient-to-r from-sky-600 to-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Bot className="w-4 h-4" />
              <span>AI Conversational Assistant</span>
              <span className="hidden md:inline-block text-[10px] px-1.5 py-0.5 rounded bg-white/20 uppercase">
                EN / தமிழ் / Tanglish
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setIntakeMode('manual');
                setPendingNavigation(currentStep || 1, 'manual');
              }}
              className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold transition cursor-pointer ${
                intakeMode === 'manual'
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <ClipboardList className="w-4 h-4" />
              <span>Manual 4-Step Form</span>
            </button>
          </div>
        </div>
      )}

      {submitError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-center gap-2.5 text-xs text-rose-800">
          <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          <span>{submitError}</span>
        </div>
      )}

      {currentStep === 5 && submittedComplaint ? (
        <div className="space-y-4">
          {multiSubmittedCount > 1 && (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center gap-2.5 text-xs text-emerald-900 font-semibold">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
              <span>
                Successfully registered {multiSubmittedCount} separate department-routed grievances from your multi-issue report. Your primary reference is shown below.
              </span>
            </div>
          )}
          <Step5Success
            complaint={submittedComplaint}
            onReset={handleResetWizard}
          />
        </div>
      ) : intakeMode === 'conversational' ? (
        <ConversationalIntakeAssistant
          onComplaintSubmitted={handleConversationalSubmitted}
          onTransferToManualWizard={handleTransferToManualWizard}
          onSwitchToManual={() => {
            setIntakeMode('manual');
            setPendingNavigation(currentStep || 1, 'manual');
          }}
        />
      ) : (
        <>
          <MultiStepProgressBar
            currentStep={currentStep}
            onStepClick={(step) => {
              setPendingNavigation(step, 'manual');
              setCurrentStep(step);
            }}
          />

          {currentStep === 1 && <Step1InputMethod onNext={handleStep1Next} />}

          {currentStep === 2 && (
            <Step2LocationPicker onNext={handleStep2Next} onBack={handleStep2Back} />
          )}

          {currentStep === 3 && (
            <Step3AIAnalysis onNext={handleStep3Next} onBack={handleStep3Back} />
          )}

          {currentStep === 4 && (
            <Step4ReviewConfirm
              onEdit={handleStep4Edit}
              onSubmit={handleStep4Submit}
            />
          )}
        </>
      )}
    </div>
  );
};
