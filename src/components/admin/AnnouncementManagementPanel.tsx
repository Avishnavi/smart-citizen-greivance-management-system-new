import React, { useState, useEffect, useCallback } from 'react';
import type { MunicipalAnnouncement } from '../../types';
import {
  fetchAdminAnnouncementsApi,
  createAnnouncementApi,
  updateAnnouncementApi,
  deactivateAnnouncementApi,
  approveAnnouncementApi,
  rejectAnnouncementApi,
  fetchActiveDepartmentsApi,
  type ActiveDepartmentOption,
} from '../../services/adminCommunicationService';
import { formatDateTime } from '../../utils/dateUtils';
import {
  Megaphone,
  Plus,
  Edit3,
  Power,
  Clock,
  Calendar,
  AlertCircle,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  Users,
  Building2,
  MapPin,
  RefreshCw,
  X,
} from 'lucide-react';

function toLocalDateTimeInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const AnnouncementManagementPanel: React.FC = () => {
  const [announcements, setAnnouncements] = useState<MunicipalAnnouncement[]>([]);
  const [departments, setDepartments] = useState<ActiveDepartmentOption[]>([]);
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'pending_approval' | 'published' | 'scheduled' | 'expired' | 'rejected' | 'deactivated'
  >('all');
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Review / Approval Action State
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionReasonInput, setRejectionReasonInput] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Create / Edit Form State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [audienceType, setAudienceType] = useState<'all_citizens' | 'department' | 'area'>(
    'all_citizens'
  );
  const [targetDepartmentId, setTargetDepartmentId] = useState('');
  const [targetArea, setTargetArea] = useState('');
  const [severity, setSeverity] = useState<'info' | 'warning' | 'urgent'>('info');
  const [publishAt, setPublishAt] = useState(() => toLocalDateTimeInput(new Date().toISOString()));
  const [expiresAt, setExpiresAt] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [annList, deptList] = await Promise.all([
        fetchAdminAnnouncementsApi('all'),
        fetchActiveDepartmentsApi().catch(() => []),
      ]);
      setAnnouncements(annList);
      setDepartments(deptList);
      if (deptList.length > 0 && !targetDepartmentId) {
        setTargetDepartmentId(deptList[0]._id);
      }
    } catch (err: any) {
      setLoadError(err.message || 'Failed to load public announcements.');
    } finally {
      setIsLoading(false);
    }
  }, [targetDepartmentId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setAudienceType('all_citizens');
    setTargetArea('');
    setSeverity('info');
    setPublishAt(toLocalDateTimeInput(new Date().toISOString()));
    setExpiresAt('');
    setFormError(null);
  };

  const handleStartEdit = (item: MunicipalAnnouncement) => {
    setEditingId(item._id);
    setTitle(item.title);
    setDescription(item.description);
    setAudienceType(item.audienceType);
    if (item.targetDepartmentId) setTargetDepartmentId(item.targetDepartmentId);
    setTargetArea(item.targetArea || '');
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
    if (audienceType === 'department' && !targetDepartmentId) {
      setFormError('Select a target department.');
      return;
    }
    if (audienceType === 'area' && targetArea.trim().length < 2) {
      setFormError('Specify a valid zone or ward name.');
      return;
    }

    const payload = {
      title: title.trim(),
      description: description.trim(),
      audienceType,
      targetDepartmentId: audienceType === 'department' ? targetDepartmentId : null,
      targetArea: audienceType === 'area' ? targetArea.trim() : '',
      severity,
      publishAt: publishAt ? new Date(publishAt).toISOString() : new Date().toISOString(),
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
    };

    setIsSaving(true);
    try {
      if (editingId) {
        await updateAnnouncementApi(editingId, payload);
        setFormSuccess('Announcement updated successfully.');
      } else {
        await createAnnouncementApi({ ...payload, isActive: true });
        setFormSuccess('Public announcement saved successfully.');
      }
      resetForm();
      await loadData();
    } catch (err: any) {
      setFormError(err.message || 'Could not save announcement.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (item: MunicipalAnnouncement) => {
    try {
      if (item.isActive) {
        await deactivateAnnouncementApi(item._id);
      } else {
        await updateAnnouncementApi(item._id, { isActive: true });
      }
      await loadData();
    } catch (err: any) {
      alert(err.message || 'Failed to update announcement status.');
    }
  };

  const handleApprove = async (item: MunicipalAnnouncement) => {
    setReviewError(null);
    setReviewingId(item._id);
    try {
      await approveAnnouncementApi(item._id);
      if (rejectingId === item._id) {
        setRejectingId(null);
        setRejectionReasonInput('');
      }
      setFormSuccess(`Approved "${item.title}" for publication.`);
      await loadData();
    } catch (err: any) {
      setReviewError(err.message || 'Could not approve announcement.');
    } finally {
      setReviewingId(null);
    }
  };

  const handleConfirmReject = async (item: MunicipalAnnouncement) => {
    const cleanReason = rejectionReasonInput.trim();
    if (cleanReason.length < 3) {
      setReviewError('Please enter a rejection reason of at least 3 characters.');
      return;
    }
    setReviewError(null);
    setReviewingId(item._id);
    try {
      await rejectAnnouncementApi(item._id, cleanReason);
      setRejectingId(null);
      setRejectionReasonInput('');
      setFormSuccess(`Rejected "${item.title}" with feedback.`);
      await loadData();
    } catch (err: any) {
      setReviewError(err.message || 'Could not reject announcement.');
    } finally {
      setReviewingId(null);
    }
  };

  const pendingAnnouncements = announcements.filter(
    (a) => a.approvalStatus === 'pending_approval'
  );

  const counts = {
    all: announcements.length,
    pending_approval: pendingAnnouncements.length,
    published: announcements.filter((a) => a.lifecycleStatus === 'published').length,
    scheduled: announcements.filter((a) => a.lifecycleStatus === 'scheduled').length,
    expired: announcements.filter((a) => a.lifecycleStatus === 'expired').length,
    rejected: announcements.filter((a) => a.approvalStatus === 'rejected').length,
    deactivated: announcements.filter((a) => a.lifecycleStatus === 'deactivated').length,
  };

  const visibleAnnouncements =
    statusFilter === 'all'
      ? announcements
      : announcements.filter(
          (a) => a.lifecycleStatus === statusFilter || a.approvalStatus === statusFilter
        );

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-amber-100 text-amber-700 border border-amber-200 flex items-center justify-center flex-shrink-0">
            <Megaphone className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold uppercase tracking-wider">
                Public Citizen Notices
              </span>
              <span className="text-xs text-slate-400 font-semibold">
                Separate from Complaint Chat
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 mt-0.5">
              Municipal Public Announcement Management
            </h2>
          </div>
        </div>

        <button
          type="button"
          onClick={loadData}
          disabled={isLoading}
          className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Pending Supervisor Approval Review Queue */}
      <div className="bg-white rounded-3xl p-5 border border-amber-200 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">
                Pending Supervisor Approval ({pendingAnnouncements.length})
              </h3>
              <p className="text-[11px] text-slate-500">
                Department-scoped notices submitted by supervisors require your approval before citizen publication.
              </p>
            </div>
          </div>
          {pendingAnnouncements.length > 0 && (
            <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-extrabold">
              {pendingAnnouncements.length} Awaiting Review
            </span>
          )}
        </div>

        {reviewError && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs font-medium flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{reviewError}</span>
          </div>
        )}

        {pendingAnnouncements.length === 0 ? (
          <div className="py-4 text-center text-xs text-slate-500 bg-slate-50/70 rounded-2xl border border-slate-100">
            No supervisor announcement submissions are currently awaiting approval.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {pendingAnnouncements.map((item) => {
              const isRejectOpen = rejectingId === item._id;
              const isBusy = reviewingId === item._id;
              return (
                <div
                  key={item._id}
                  className="p-4 rounded-2xl border border-amber-200 bg-amber-50/40 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-extrabold uppercase">
                          Pending Approval
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-[10px] font-bold text-indigo-800 inline-flex items-center gap-1">
                          <Building2 className="w-3 h-3" />
                          <span>{item.submittedByDepartmentName || item.targetDepartmentName || 'Department'}</span>
                        </span>
                        <span className="text-[10px] text-slate-500 font-semibold">
                          by {item.createdByName || 'Supervisor'}
                        </span>
                      </div>
                      <h4 className="text-sm font-black text-slate-900">{item.title}</h4>
                    </div>
                  </div>

                  <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                    {item.description}
                  </p>

                  <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-500 font-mono">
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
                  </div>

                  {!isRejectOpen ? (
                    <div className="flex items-center gap-2 pt-2 border-t border-amber-200/70">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleApprove(item)}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{isBusy ? 'Processing...' : 'Approve'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setRejectingId(item._id);
                          setRejectionReasonInput('');
                          setReviewError(null);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-white border border-rose-200 space-y-2">
                      <label className="block text-[11px] font-bold text-rose-900">
                        Rejection Reason (Required) *
                      </label>
                      <textarea
                        rows={2}
                        maxLength={500}
                        value={rejectionReasonInput}
                        onChange={(e) => setRejectionReasonInput(e.target.value)}
                        placeholder="Explain what needs correction before citizen publication..."
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/20 resize-none"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleConfirmReject(item)}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? 'Rejecting...' : 'Confirm Rejection'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setRejectingId(null);
                            setRejectionReasonInput('');
                            setReviewError(null);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Split: Form + Announcement History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Create / Edit Form */}
        <div className="lg:col-span-5 bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              {editingId ? <Edit3 className="w-4 h-4 text-sky-600" /> : <Plus className="w-4 h-4 text-amber-600" />}
              <span>{editingId ? 'Edit Public Announcement' : 'Publish New Announcement'}</span>
            </h3>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs font-bold text-slate-500 hover:text-slate-800 inline-flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Announcement Title *</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={160}
                placeholder="e.g. Scheduled Water Pipeline Maintenance in Zone 8"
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
                placeholder="Provide clear instructions, timings, and citizen advisory details..."
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 resize-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Target Audience</label>
                <select
                  value={audienceType}
                  onChange={(e) => setAudienceType(e.target.value as any)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
                >
                  <option value="all_citizens">All Citizens</option>
                  <option value="department">Department-Associated Citizens</option>
                  <option value="area">Specific Zone / Area</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Advisory Level</label>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as any)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
                >
                  <option value="info">General Info</option>
                  <option value="warning">Service Advisory</option>
                  <option value="urgent">Urgent Notice</option>
                </select>
              </div>
            </div>

            {audienceType === 'department' && (
              <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-xl space-y-1.5">
                <label className="block font-bold text-indigo-950">Target Department *</label>
                <select
                  value={targetDepartmentId}
                  onChange={(e) => setTargetDepartmentId(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-indigo-200 rounded-lg font-semibold text-slate-800"
                >
                  {departments.map((d) => (
                    <option key={d._id} value={d._id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-indigo-800">
                  Displayed to authenticated citizens who have complaints routed to this department.
                </p>
              </div>
            )}

            {audienceType === 'area' && (
              <div className="p-3 bg-sky-50/70 border border-sky-200 rounded-xl space-y-1.5">
                <label className="block font-bold text-sky-950">Target Zone / Ward *</label>
                <input
                  type="text"
                  value={targetArea}
                  onChange={(e) => setTargetArea(e.target.value)}
                  placeholder="e.g. Zone 8 (Anna Nagar) or Ward 102"
                  className="w-full px-3 py-2 bg-white border border-sky-200 rounded-lg text-slate-800"
                />
                <p className="text-[10px] text-sky-800">
                  Displayed to logged-in citizens whose profile zone or ward matches this value.
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Publication Date *</label>
                <input
                  type="datetime-local"
                  value={publishAt}
                  onChange={(e) => setPublishAt(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-800"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Expiry Date (Optional)
                </label>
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
              <Megaphone className="w-4 h-4 text-amber-400" />
              <span>
                {isSaving
                  ? 'Saving...'
                  : editingId
                    ? 'Save Announcement Changes'
                    : 'Publish Announcement'}
              </span>
            </button>
          </form>
        </div>

        {/* Announcements History List */}
        <div className="lg:col-span-7 bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="text-sm font-black text-slate-900">
              Announcement History ({visibleAnnouncements.length})
            </h3>

            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {(
                [
                  { id: 'all', label: 'all' },
                  { id: 'pending_approval', label: 'pending' },
                  { id: 'published', label: 'published' },
                  { id: 'scheduled', label: 'scheduled' },
                  { id: 'expired', label: 'expired' },
                  { id: 'rejected', label: 'rejected' },
                  { id: 'deactivated', label: 'deactivated' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  className={`px-2.5 py-1 rounded-lg font-bold capitalize transition cursor-pointer ${
                    statusFilter === st.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {st.label} ({counts[st.id]})
                </button>
              ))}
            </div>
          </div>

          {loadError ? (
            <div className="p-6 text-center text-xs text-rose-600">{loadError}</div>
          ) : visibleAnnouncements.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              No announcements in this status view.
            </div>
          ) : (
            <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
              {visibleAnnouncements.map((item) => {
                const statusBadge =
                  item.lifecycleStatus === 'published'
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                    : item.lifecycleStatus === 'scheduled'
                      ? 'bg-sky-100 text-sky-800 border-sky-200'
                      : item.lifecycleStatus === 'pending_approval'
                        ? 'bg-amber-100 text-amber-900 border-amber-200'
                        : item.lifecycleStatus === 'rejected'
                          ? 'bg-rose-100 text-rose-800 border-rose-200'
                          : item.lifecycleStatus === 'expired'
                            ? 'bg-slate-100 text-slate-600 border-slate-200'
                            : 'bg-rose-100 text-rose-800 border-rose-200';

                return (
                  <div
                    key={item._id}
                    className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold uppercase ${statusBadge}`}
                          >
                            {item.lifecycleStatus === 'pending_approval'
                              ? 'Pending Approval'
                              : item.lifecycleStatus}
                          </span>
                          {item.submittedByRole === 'department_supervisor' && (
                            <span className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-[10px] font-bold text-indigo-800">
                              Submitted by {item.createdByName || 'Supervisor'}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-bold text-slate-700 inline-flex items-center gap-1">
                            {item.audienceType === 'all_citizens' ? (
                              <>
                                <Users className="w-3 h-3 text-sky-600" />
                                <span>All Citizens</span>
                              </>
                            ) : item.audienceType === 'department' ? (
                              <>
                                <Building2 className="w-3 h-3 text-indigo-600" />
                                <span>Dept: {item.targetDepartmentName}</span>
                              </>
                            ) : (
                              <>
                                <MapPin className="w-3 h-3 text-amber-600" />
                                <span>Area: {item.targetArea}</span>
                              </>
                            )}
                          </span>
                        </div>
                        <h4 className="text-sm font-black text-slate-900">{item.title}</h4>
                      </div>

                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(item)}
                          className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-sky-50 text-slate-600 hover:text-sky-700 transition"
                          title="Edit Announcement"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {item.approvalStatus === 'approved' && (
                          <button
                            type="button"
                            onClick={() => handleToggleActive(item)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 transition cursor-pointer ${
                              item.isActive
                                ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            }`}
                          >
                            <Power className="w-3 h-3" />
                            <span>{item.isActive ? 'Deactivate' : 'Reactivate'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                      {item.description}
                    </p>

                    {item.approvalStatus === 'rejected' && item.rejectionReason && (
                      <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-800">
                        <strong>Rejection Reason:</strong> {item.rejectionReason}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-4 text-[10px] text-slate-500 font-mono pt-1 border-t border-slate-200/70">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        Published: {formatDateTime(item.publishAt)}
                      </span>
                      {item.expiresAt && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          Expires: {formatDateTime(item.expiresAt)}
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
