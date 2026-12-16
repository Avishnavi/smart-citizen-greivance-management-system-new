import React, { useState, useEffect, useCallback } from 'react';
import type { MunicipalAnnouncement } from '../../types';
import { useAuth } from '../../context/AuthContext';
import {
  fetchSupervisorAnnouncementsApi,
  createSupervisorAnnouncementApi,
  updateSupervisorAnnouncementApi,
} from '../../services/adminCommunicationService';
import { formatDateTime } from '../../utils/dateUtils';
import {
  Megaphone,
  Plus,
  Edit3,
  Clock,
  Calendar,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Building2,
  RefreshCw,
  Send,
  X,
  Info,
} from 'lucide-react';

function toLocalDateTimeInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const SupervisorAnnouncementsPanel: React.FC = () => {
  const { user } = useAuth();
  const [announcements, setAnnouncements] = useState<MunicipalAnnouncement[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending_approval' | 'approved' | 'rejected'>('all');
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create / Edit / Resubmit Form State
  const [editingItem, setEditingItem] = useState<MunicipalAnnouncement | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<'info' | 'warning' | 'urgent'>('info');
  const [publishAt, setPublishAt] = useState(() => toLocalDateTimeInput(new Date().toISOString()));
  const [expiresAt, setExpiresAt] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const loadSubmissions = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const list = await fetchSupervisorAnnouncementsApi();
      setAnnouncements(list);
    } catch (err: any) {
      setLoadError(err.message || 'Could not load department announcement submissions.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSubmissions();
  }, [loadSubmissions]);

  const resetForm = () => {
    setEditingItem(null);
    setTitle('');
    setDescription('');
    setSeverity('info');
    setPublishAt(toLocalDateTimeInput(new Date().toISOString()));
    setExpiresAt('');
    setFormError(null);
  };

  const handleStartEdit = (item: MunicipalAnnouncement) => {
    setEditingItem(item);
    setTitle(item.title);
    setDescription(item.description);
    setSeverity(item.severity);
    setPublishAt(toLocalDateTimeInput(item.publishAt));
    setExpiresAt(toLocalDateTimeInput(item.expiresAt));
    setFormError(null);
    setFormSuccess(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (title.trim().length < 3) {
      setFormError('Title must be at least 3 characters.');
      return;
    }
    if (description.trim().length < 5) {
      setFormError('Description must be at least 5 characters.');
      return;
    }

    const payload = {
      title: title.trim(),
      description: description.trim(),
      severity,
      publishAt: publishAt ? new Date(publishAt).toISOString() : new Date().toISOString(),
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
    };

    setIsSaving(true);
    try {
      if (editingItem) {
        await updateSupervisorAnnouncementApi(editingItem._id, payload);
        setFormSuccess(
          editingItem.approvalStatus === 'approved'
            ? 'Changes saved. This previously approved notice has returned to Pending Approval.'
            : editingItem.approvalStatus === 'rejected'
              ? 'Notice updated and resubmitted for Central Admin approval.'
              : 'Pending submission updated successfully.'
        );
      } else {
        await createSupervisorAnnouncementApi(payload);
        setFormSuccess('Department notice submitted and awaiting Central Admin approval.');
      }
      resetForm();
      await loadSubmissions();
    } catch (err: any) {
      setFormError(err.message || 'Could not save department announcement.');
    } finally {
      setIsSaving(false);
    }
  };

  const counts = {
    all: announcements.length,
    pending_approval: announcements.filter((a) => a.approvalStatus === 'pending_approval').length,
    approved: announcements.filter((a) => a.approvalStatus === 'approved').length,
    rejected: announcements.filter((a) => a.approvalStatus === 'rejected').length,
  };

  const visibleAnnouncements =
    statusFilter === 'all'
      ? announcements
      : announcements.filter((a) => a.approvalStatus === statusFilter);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-amber-100 text-amber-700 border border-amber-200 flex items-center justify-center flex-shrink-0">
            <Megaphone className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold uppercase tracking-wider">
                Central Admin Approval Required
              </span>
              <span className="inline-flex items-center gap-1 text-xs text-slate-500 font-semibold">
                <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                {user?.departmentName || 'Assigned Department'}
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 mt-0.5">
              Department Public Announcement Submissions
            </h2>
          </div>
        </div>

        <button
          type="button"
          onClick={loadSubmissions}
          disabled={isLoading}
          className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Split: Form + Supervisor Submissions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Submission Form */}
        <div className="lg:col-span-5 bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              {editingItem ? (
                <Edit3 className="w-4 h-4 text-sky-600" />
              ) : (
                <Plus className="w-4 h-4 text-amber-600" />
              )}
              <span>
                {editingItem
                  ? editingItem.approvalStatus === 'rejected'
                    ? 'Edit & Resubmit Notice'
                    : 'Edit Department Notice'
                  : 'Submit Department Announcement'}
              </span>
            </h3>
            {editingItem && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs font-bold text-slate-500 hover:text-slate-800 inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            )}
          </div>

          <div className="p-3 rounded-2xl bg-indigo-50/70 border border-indigo-200 text-[11px] text-indigo-900 space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-indigo-600" />
              <span>Department Scope: {user?.departmentName || 'Your Department'}</span>
            </div>
            <p className="text-indigo-800 leading-relaxed">
              Department notices are sent to Central Admin for approval before becoming visible to
              department-associated citizens.
            </p>
          </div>

          {editingItem?.approvalStatus === 'approved' && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
              <Info className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
              <span>
                Editing a previously approved announcement automatically returns it to{' '}
                <strong>Pending Approval</strong> and hides it from citizens until re-approved.
              </span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Announcement Title *</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={160}
                placeholder="e.g. Scheduled Road Repair Advisory"
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Description *</label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={4}
                maxLength={2000}
                placeholder="Provide clear citizen instructions, affected localities, and timelines..."
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 resize-none"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Advisory Level</label>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as 'info' | 'warning' | 'urgent')}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
              >
                <option value="info">General Info</option>
                <option value="warning">Service Advisory</option>
                <option value="urgent">Urgent Notice</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Requested Publish Date *</label>
                <input
                  type="datetime-local"
                  value={publishAt}
                  onChange={(e) => setPublishAt(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-800"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Expiry Date (Optional)</label>
                <input
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-800"
                />
              </div>
            </div>

            {formError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 font-medium flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {formSuccess && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                <span>{formSuccess}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isSaving}
              className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold inline-flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-4 h-4 text-amber-400" />
              <span>
                {isSaving
                  ? 'Submitting...'
                  : editingItem
                    ? editingItem.approvalStatus === 'rejected'
                      ? 'Resubmit for Approval'
                      : 'Save & Submit for Approval'
                    : 'Submit for Central Admin Approval'}
              </span>
            </button>
          </form>
        </div>

        {/* Supervisor's Submitted Announcements */}
        <div className="lg:col-span-7 bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="text-sm font-black text-slate-900">
              Your Department Submissions ({visibleAnnouncements.length})
            </h3>

            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'pending_approval', label: 'Pending Approval' },
                  { id: 'approved', label: 'Approved' },
                  { id: 'rejected', label: 'Rejected' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {tab.label} ({counts[tab.id]})
                </button>
              ))}
            </div>
          </div>

          {loadError ? (
            <div className="p-6 text-center space-y-2">
              <p className="text-xs text-rose-600">{loadError}</p>
              <button
                type="button"
                onClick={loadSubmissions}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : visibleAnnouncements.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              No department announcement submissions in this status view.
            </div>
          ) : (
            <div className="space-y-3 max-h-[560px] overflow-y-auto pr-1">
              {visibleAnnouncements.map((item) => {
                const approvalBadge =
                  item.approvalStatus === 'approved'
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                    : item.approvalStatus === 'rejected'
                      ? 'bg-rose-100 text-rose-800 border-rose-200'
                      : 'bg-amber-100 text-amber-800 border-amber-200';

                const approvalLabel =
                  item.approvalStatus === 'approved'
                    ? 'Approved'
                    : item.approvalStatus === 'rejected'
                      ? 'Rejected'
                      : 'Pending Approval';

                return (
                  <div
                    key={item._id}
                    className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold uppercase ${approvalBadge}`}
                          >
                            {approvalLabel}
                          </span>
                          {item.approvalStatus === 'approved' && (
                            <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-bold text-slate-600 uppercase">
                              {item.lifecycleStatus}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-bold text-slate-700 inline-flex items-center gap-1">
                            <Building2 className="w-3 h-3 text-indigo-600" />
                            <span>{item.targetDepartmentName || user?.departmentName}</span>
                          </span>
                        </div>
                        <h4 className="text-sm font-black text-slate-900">{item.title}</h4>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleStartEdit(item)}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-sky-50 text-slate-700 hover:text-sky-700 text-[11px] font-bold inline-flex items-center gap-1 flex-shrink-0 transition cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>
                          {item.approvalStatus === 'rejected'
                            ? 'Edit & Resubmit'
                            : 'Edit'}
                        </span>
                      </button>
                    </div>

                    <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                      {item.description}
                    </p>

                    {item.approvalStatus === 'rejected' && item.rejectionReason && (
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1">
                        <div className="font-bold flex items-center gap-1.5 text-rose-800">
                          <XCircle className="w-3.5 h-3.5 text-rose-600" />
                          <span>Central Admin Rejection Reason</span>
                        </div>
                        <p className="text-rose-800">{item.rejectionReason}</p>
                        {item.reviewedByName && (
                          <p className="text-[10px] text-rose-600 font-mono">
                            Reviewed by {item.reviewedByName}
                            {item.reviewedAt ? ` on ${formatDateTime(item.reviewedAt)}` : ''}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-4 text-[10px] text-slate-500 font-mono pt-1 border-t border-slate-200/70">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        Publish: {formatDateTime(item.publishAt)}
                      </span>
                      {item.expiresAt && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          Expires: {formatDateTime(item.expiresAt)}
                        </span>
                      )}
                      {item.approvalStatus === 'approved' && item.reviewedByName && (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <CheckCircle2 className="w-3 h-3" />
                          Approved by {item.reviewedByName}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
