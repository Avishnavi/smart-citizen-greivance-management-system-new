import type {
  AdminSupervisorThreadSummary,
  AdminSupervisorMessage,
  MunicipalAnnouncement,
} from '../types';
import { fetchApi } from './api';

export interface ActiveDepartmentOption {
  _id: string;
  name: string;
  code: string;
}

// ─── Admin–Supervisor 1-to-1 Internal Communication APIs ──────────────────────

export async function fetchAdminSupervisorThreadsApi(): Promise<AdminSupervisorThreadSummary[]> {
  const res = await fetchApi<AdminSupervisorThreadSummary[]>('/admin-supervisor-chat/threads');
  return Array.isArray(res) ? res : [];
}

export async function fetchAdminSupervisorMessagesApi(
  supervisorId: string,
  options: { adminId?: string; markRead?: boolean } = {}
): Promise<AdminSupervisorMessage[]> {
  const cleanSupId = encodeURIComponent(supervisorId.trim());
  const params = new URLSearchParams();
  if (options.adminId) params.set('adminId', options.adminId);
  if (options.markRead === false) params.set('markRead', 'false');

  const query = params.toString() ? `?${params.toString()}` : '';
  const res = await fetchApi<AdminSupervisorMessage[]>(
    `/admin-supervisor-chat/conversations/${cleanSupId}/messages${query}`
  );
  return Array.isArray(res) ? res : [];
}

export async function sendAdminSupervisorMessageApi(
  supervisorId: string,
  payload: {
    message: string;
    complaintId?: string;
    adminId?: string;
    attachments?: string[];
  }
): Promise<AdminSupervisorMessage> {
  const cleanSupId = encodeURIComponent(supervisorId.trim());
  return fetchApi<AdminSupervisorMessage>(
    `/admin-supervisor-chat/conversations/${cleanSupId}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({
        message: payload.message.trim(),
        complaintId: payload.complaintId?.trim() || undefined,
        adminId: payload.adminId || undefined,
        attachments: payload.attachments || [],
      }),
    }
  );
}

// ─── Public Municipal Announcement APIs ──────────────────────────────────────

export async function fetchPublicAnnouncementsApi(): Promise<MunicipalAnnouncement[]> {
  const res = await fetchApi<MunicipalAnnouncement[]>('/announcements/public');
  return Array.isArray(res) ? res : [];
}

export async function fetchAdminAnnouncementsApi(
  status?:
    | 'all'
    | 'published'
    | 'scheduled'
    | 'expired'
    | 'deactivated'
    | 'pending_approval'
    | 'approved'
    | 'rejected'
): Promise<MunicipalAnnouncement[]> {
  const query = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
  const res = await fetchApi<MunicipalAnnouncement[]>(`/announcements/admin${query}`);
  return Array.isArray(res) ? res : [];
}

export async function fetchSupervisorAnnouncementsApi(): Promise<MunicipalAnnouncement[]> {
  const res = await fetchApi<MunicipalAnnouncement[]>('/announcements/supervisor');
  return Array.isArray(res) ? res : [];
}

export async function createSupervisorAnnouncementApi(payload: {
  title: string;
  description: string;
  severity?: 'info' | 'warning' | 'urgent';
  publishAt?: string;
  expiresAt?: string | null;
}): Promise<MunicipalAnnouncement> {
  return fetchApi<MunicipalAnnouncement>('/announcements/supervisor', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateSupervisorAnnouncementApi(
  id: string,
  payload: {
    title?: string;
    description?: string;
    severity?: 'info' | 'warning' | 'urgent';
    publishAt?: string;
    expiresAt?: string | null;
  }
): Promise<MunicipalAnnouncement> {
  return fetchApi<MunicipalAnnouncement>(`/announcements/supervisor/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function approveAnnouncementApi(id: string): Promise<MunicipalAnnouncement> {
  return fetchApi<MunicipalAnnouncement>(`/announcements/${encodeURIComponent(id)}/approve`, {
    method: 'PATCH',
  });
}

export async function rejectAnnouncementApi(
  id: string,
  rejectionReason: string
): Promise<MunicipalAnnouncement> {
  return fetchApi<MunicipalAnnouncement>(`/announcements/${encodeURIComponent(id)}/reject`, {
    method: 'PATCH',
    body: JSON.stringify({ rejectionReason }),
  });
}

export async function createAnnouncementApi(payload: {
  title: string;
  description: string;
  audienceType: 'all_citizens' | 'department' | 'area';
  targetDepartmentId?: string | null;
  targetArea?: string;
  severity?: 'info' | 'warning' | 'urgent';
  publishAt?: string;
  expiresAt?: string | null;
  isActive?: boolean;
}): Promise<MunicipalAnnouncement> {
  return fetchApi<MunicipalAnnouncement>('/announcements', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAnnouncementApi(
  id: string,
  payload: {
    title?: string;
    description?: string;
    audienceType?: 'all_citizens' | 'department' | 'area';
    targetDepartmentId?: string | null;
    targetArea?: string;
    severity?: 'info' | 'warning' | 'urgent';
    publishAt?: string;
    expiresAt?: string | null;
    isActive?: boolean;
  }
): Promise<MunicipalAnnouncement> {
  return fetchApi<MunicipalAnnouncement>(`/announcements/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function deactivateAnnouncementApi(id: string): Promise<MunicipalAnnouncement> {
  return fetchApi<MunicipalAnnouncement>(`/announcements/${encodeURIComponent(id)}/deactivate`, {
    method: 'PATCH',
  });
}

export async function fetchActiveDepartmentsApi(): Promise<ActiveDepartmentOption[]> {
  const res = await fetchApi<ActiveDepartmentOption[]>('/departments');
  return Array.isArray(res) ? res : [];
}
