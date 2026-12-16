import React, { useState, useEffect, useRef, useCallback } from 'react';
import type {
  DepartmentTask,
  OfficialComplaintMessage,
  DepartmentChatGroup,
  EligibleGroupStaffResponse,
} from '../../types';
import {
  fetchDepartmentMessagesApi,
  sendDepartmentMessageApi,
  fetchEligibleGroupStaffApi,
  fetchComplaintChatGroupsApi,
  createComplaintChatGroupApi,
  fetchGroupMessagesApi,
  sendGroupMessageApi,
} from '../../services/complaintService';
import { formatDateTime } from '../../utils/dateUtils';
import { useAuth } from '../../context/AuthContext';
import {
  MessageSquare,
  Send,
  Building2,
  Paperclip,
  AlertCircle,
  RotateCcw,
  ShieldCheck,
  User,
  ExternalLink,
  Lock,
  X,
  Clock,
  Layers,
  Filter,
  Shield,
  Users,
  Plus,
  ArrowLeft,
  CheckCircle2,
} from 'lucide-react';

interface DepartmentOfficerChatModalProps {
  isOpen: boolean;
  task: DepartmentTask | null;
  onClose: () => void;
  complaintId?: string;
  departmentId?: string;
  departmentName?: string;
  accessMode?: 'full' | 'group_only';
  initialScope?: 'task' | 'department' | 'group';
  initialGroupId?: string;
}

const POLL_INTERVAL_MS = 12000;

function mergeUniqueChronological(
  incoming: OfficialComplaintMessage[]
): OfficialComplaintMessage[] {
  const seen = new Map<string, OfficialComplaintMessage>();
  for (const msg of incoming) {
    if (msg && msg._id) {
      seen.set(msg._id, msg);
    }
  }
  return Array.from(seen.values()).sort((a, b) => {
    const tA = new Date(a.createdAt).getTime();
    const tB = new Date(b.createdAt).getTime();
    if (tA !== tB) return tA - tB;
    return a._id.localeCompare(b._id);
  });
}

export const DepartmentOfficerChatModal: React.FC<DepartmentOfficerChatModalProps> = ({
  isOpen,
  task,
  onClose,
  complaintId: propComplaintId,
  departmentId: propDepartmentId,
  departmentName: propDepartmentName,
  accessMode = 'full',
  initialScope,
  initialGroupId,
}) => {
  const { user } = useAuth();

  const complaintId = task?.complaintId || propComplaintId || '';
  const departmentId = task?.departmentId || propDepartmentId || user?.departmentId || '';
  const departmentName =
    task?.departmentName || propDepartmentName || user?.departmentName || 'Department';

  // Never allow a complaint ID to masquerade as a task ID
  const validTaskId =
    task?.taskId && task.taskId !== complaintId ? task.taskId : undefined;

  const isSupervisor = user?.role === 'department_supervisor';
  const isEmployee = user?.role === 'department_employee';
  const groupOnlyMode = accessMode === 'group_only' || (isEmployee && !validTaskId);

  const defaultScope: 'task' | 'department' | 'group' = groupOnlyMode
    ? 'group'
    : initialScope || (validTaskId ? 'task' : 'department');

  // Scope: task-specific, department-wide, or cross-department group chat
  const [conversationScope, setConversationScope] = useState<'task' | 'department' | 'group'>(
    defaultScope
  );
  const [roleFilter, setRoleFilter] = useState<'all' | 'supervisor' | 'employee'>('all');

  // Regular department/task message state
  const [messages, setMessages] = useState<OfficialComplaintMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Cross-department group state
  const [groups, setGroups] = useState<DepartmentChatGroup[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<DepartmentChatGroup | null>(null);
  const [groupMessages, setGroupMessages] = useState<OfficialComplaintMessage[]>([]);
  const [groupMsgsLoading, setGroupMsgsLoading] = useState(false);
  const [groupMsgsError, setGroupMsgsError] = useState<string | null>(null);
  const [showParticipantsBar, setShowParticipantsBar] = useState(false);

  // Supervisor-only group creation state
  const [eligibleStaffData, setEligibleStaffData] = useState<EligibleGroupStaffResponse | null>(null);
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [showCreateConfirm, setShowCreateConfirm] = useState(false);
  const [createGroupError, setCreateGroupError] = useState<string | null>(null);
  const [isCreatingGroup, setIsCreatingGroup] = useState(false);

  // Composer state (strictly internal only)
  const [inputText, setInputText] = useState<string>('');
  const [isSending, setIsSending] = useState<boolean>(false);
  const [sendError, setSendError] = useState<string | null>(null);

  // Attachments state
  const [attachments, setAttachments] = useState<string[]>([]);
  const [showAttachDrawer, setShowAttachDrawer] = useState<boolean>(false);
  const [attachmentUrlInput, setAttachmentUrlInput] = useState<string>('');

  // Refs for polling guard, unmount safety, and scroll preservation
  const isFetchingRef = useRef<boolean>(false);
  const isFetchingGroupRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const shouldScrollToBottomRef = useRef<boolean>(true);
  const hasAppliedInitialGroupRef = useRef<boolean>(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Reset modal state on open/target change
  useEffect(() => {
    if (isOpen) {
      hasAppliedInitialGroupRef.current = false;
      setConversationScope(
        groupOnlyMode ? 'group' : initialScope || (validTaskId ? 'task' : 'department')
      );
      setRoleFilter('all');
      setSelectedGroup(null);
      setGroupMessages([]);
      setIsCreateGroupOpen(false);
      setShowCreateConfirm(false);
      setNewGroupName('');
      setSelectedMemberIds(user?.id ? [user.id] : []);
      setCreateGroupError(null);
      setGroupsError(null);
      setGroupMsgsError(null);
      setSendError(null);
      setLoadError(null);
      setShowParticipantsBar(false);
      shouldScrollToBottomRef.current = true;
    } else {
      hasAppliedInitialGroupRef.current = false;
      setMessages([]);
      setGroups([]);
      setGroupMessages([]);
      setSelectedGroup(null);
      setEligibleStaffData(null);
      setInputText('');
      setAttachments([]);
      setShowAttachDrawer(false);
      setAttachmentUrlInput('');
    }
  }, [isOpen, complaintId, departmentId, validTaskId, user?.id, groupOnlyMode, initialScope]);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  };

  const isNearBottom = (): boolean => {
    const el = scrollContainerRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 90;
  };

  // Load regular department / task messages (strictly skipped in group_only or group scope)
  const loadMessages = useCallback(
    async (options: { silent?: boolean; forceScrollBottom?: boolean } = {}) => {
      if (!isOpen || !complaintId || !departmentId || groupOnlyMode || conversationScope === 'group') {
        return;
      }
      if (isFetchingRef.current) return;

      isFetchingRef.current = true;
      const { silent = false, forceScrollBottom = false } = options;
      const wasNearBottom = forceScrollBottom || isNearBottom();

      if (!silent) {
        setIsLoading(true);
        setLoadError(null);
      }

      try {
        const list = await fetchDepartmentMessagesApi(complaintId, departmentId, {
          taskId: conversationScope === 'task' && validTaskId ? validTaskId : undefined,
        });

        if (!isMountedRef.current) return;
        shouldScrollToBottomRef.current = wasNearBottom;
        setMessages(mergeUniqueChronological(list));
        if (!silent) setLoadError(null);
      } catch (err: any) {
        if (!isMountedRef.current) return;
        if (!silent) {
          console.warn('Failed to load internal department messages:', err);
          setLoadError(err.message || 'Could not load internal conversation messages.');
        }
      } finally {
        isFetchingRef.current = false;
        if (!silent && isMountedRef.current) {
          setIsLoading(false);
        }
      }
    },
    [isOpen, complaintId, departmentId, groupOnlyMode, conversationScope, validTaskId]
  );

  // Load accessible cross-department groups (and eligible staff for supervisors)
  const loadGroupsMetadata = useCallback(
    async (silent = false) => {
      if (!isOpen || !complaintId) return;
      if (!silent) {
        setGroupsLoading(true);
        setGroupsError(null);
      }
      try {
        const fetchedGroups = await fetchComplaintChatGroupsApi(complaintId);
        if (!isMountedRef.current) return;
        setGroups(fetchedGroups);
        setGroupsError(null);

        // Keep selectedGroup metadata fresh or apply initialGroupId / single-group selection once
        setSelectedGroup((prev) => {
          if (prev) {
            const updated = fetchedGroups.find((g) => g._id === prev._id);
            return updated || prev;
          }
          if (!hasAppliedInitialGroupRef.current) {
            if (initialGroupId) {
              const matched = fetchedGroups.find((g) => g._id === initialGroupId);
              if (matched) {
                hasAppliedInitialGroupRef.current = true;
                return matched;
              }
            }
            if (groupOnlyMode && fetchedGroups.length === 1) {
              hasAppliedInitialGroupRef.current = true;
              return fetchedGroups[0];
            }
          }
          return null;
        });

        if (isSupervisor && !groupOnlyMode) {
          try {
            const eligible = await fetchEligibleGroupStaffApi(complaintId);
            if (isMountedRef.current) {
              setEligibleStaffData(eligible);
            }
          } catch {
            // Non-fatal: supervisor may not have eligible-staff data if complaint unavailable
          }
        }
      } catch (err: any) {
        if (!isMountedRef.current) return;
        if (!silent) {
          setGroupsError(err.message || 'Could not load cross-department groups.');
        }
      } finally {
        if (!silent && isMountedRef.current) {
          setGroupsLoading(false);
        }
      }
    },
    [isOpen, complaintId, isSupervisor, groupOnlyMode, initialGroupId]
  );

  // Load messages for selected cross-department group
  const loadGroupMessages = useCallback(
    async (
      groupIdToLoad: string,
      options: { silent?: boolean; forceScrollBottom?: boolean } = {}
    ) => {
      if (!isOpen || !complaintId || !groupIdToLoad) return;
      if (isFetchingGroupRef.current) return;

      isFetchingGroupRef.current = true;
      const { silent = false, forceScrollBottom = false } = options;
      const wasNearBottom = forceScrollBottom || isNearBottom();

      if (!silent) {
        setGroupMsgsLoading(true);
        setGroupMsgsError(null);
      }

      try {
        const list = await fetchGroupMessagesApi(complaintId, groupIdToLoad);
        if (!isMountedRef.current) return;
        shouldScrollToBottomRef.current = wasNearBottom;
        setGroupMessages(mergeUniqueChronological(list));
        setGroupMsgsError(null);
      } catch (err: any) {
        if (!isMountedRef.current) return;
        setGroupMsgsError(
          err.message || 'This group conversation is inaccessible, archived, or you are no longer a member.'
        );
      } finally {
        isFetchingGroupRef.current = false;
        if (!silent && isMountedRef.current) {
          setGroupMsgsLoading(false);
        }
      }
    },
    [isOpen, complaintId]
  );

  // Initial metadata load for Group tab badge & supervisor create availability
  useEffect(() => {
    if (isOpen && complaintId) {
      loadGroupsMetadata(false);
    }
  }, [isOpen, complaintId, loadGroupsMetadata]);

  // Initial load + 12-second background polling for active scope (department/task OR group)
  useEffect(() => {
    if (!isOpen || !complaintId) return;

    let cancelled = false;

    if (conversationScope === 'group' || groupOnlyMode) {
      if (selectedGroup?._id) {
        loadGroupMessages(selectedGroup._id, { silent: false, forceScrollBottom: true });
      }
    } else if (departmentId) {
      loadMessages({ silent: false, forceScrollBottom: true });
    }

    const intervalId = window.setInterval(() => {
      if (cancelled || !isOpen) return;
      if (conversationScope === 'group' || groupOnlyMode) {
        if (selectedGroup?._id && !groupMsgsError) {
          loadGroupMessages(selectedGroup._id, { silent: true, forceScrollBottom: false });
        } else {
          loadGroupsMetadata(true);
        }
      } else if (departmentId) {
        loadMessages({ silent: true, forceScrollBottom: false });
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [
    isOpen,
    complaintId,
    departmentId,
    groupOnlyMode,
    conversationScope,
    selectedGroup?._id,
    groupMsgsError,
    loadMessages,
    loadGroupMessages,
    loadGroupsMetadata,
  ]);

  useEffect(() => {
    if (shouldScrollToBottomRef.current) {
      scrollToBottom('smooth');
      shouldScrollToBottomRef.current = false;
    }
  }, [messages, groupMessages, roleFilter, conversationScope, selectedGroup?._id]);

  if (!isOpen) return null;

  const activeMessages = conversationScope === 'group' ? groupMessages : messages;
  const activeLoading = conversationScope === 'group' ? groupMsgsLoading : isLoading;
  const activeError = conversationScope === 'group' ? groupMsgsError : loadError;

  const handleToggleMemberSelection = (memberId: string) => {
    if (user?.id && memberId === user.id) return; // Creator stays included
    setCreateGroupError(null);
    setSelectedMemberIds((prev) =>
      prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId]
    );
  };

  const handlePrepareCreateConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setCreateGroupError(null);
    if (newGroupName.trim().length < 3) {
      setCreateGroupError('Enter a meaningful group name (at least 3 characters).');
      return;
    }
    const staffById = new Map(
      (eligibleStaffData?.eligibleStaff || []).map((s) => [s._id, s])
    );
    const representedDepts = new Set(
      selectedMemberIds
        .map((id) => staffById.get(id)?.departmentId)
        .filter((d): d is string => Boolean(d))
    );
    if (user?.departmentId) representedDepts.add(user.departmentId);

    if (representedDepts.size < 2) {
      setCreateGroupError(
        'Select at least one authorized staff member from another participating department.'
      );
      return;
    }
    setShowCreateConfirm(true);
  };

  const handleConfirmCreateGroup = async () => {
    if (!complaintId || isCreatingGroup) return;
    setIsCreatingGroup(true);
    setCreateGroupError(null);
    try {
      const createdGroup = await createComplaintChatGroupApi(complaintId, {
        groupName: newGroupName.trim(),
        memberIds: selectedMemberIds,
      });
      if (!isMountedRef.current) return;
      setGroups((prev) => [createdGroup, ...prev]);
      setSelectedGroup(createdGroup);
      setGroupMessages([]);
      setGroupMsgsError(null);
      setIsCreateGroupOpen(false);
      setShowCreateConfirm(false);
      setNewGroupName('');
      setSelectedMemberIds(user?.id ? [user.id] : []);
      shouldScrollToBottomRef.current = true;
    } catch (err: any) {
      if (!isMountedRef.current) return;
      setCreateGroupError(err.message || 'Failed to create cross-department group.');
      setShowCreateConfirm(false);
    } finally {
      if (isMountedRef.current) {
        setIsCreatingGroup(false);
      }
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || isSending || !complaintId) return;

    setIsSending(true);
    setSendError(null);

    try {
      if (conversationScope === 'group') {
        if (!selectedGroup?._id) {
          setSendError('Select a group conversation first.');
          return;
        }
        const created = await sendGroupMessageApi(complaintId, selectedGroup._id, {
          message: inputText.trim(),
          attachments: attachments.length > 0 ? attachments : undefined,
        });
        setInputText('');
        setAttachments([]);
        setShowAttachDrawer(false);
        setAttachmentUrlInput('');
        shouldScrollToBottomRef.current = true;
        setGroupMessages((prev) => mergeUniqueChronological([...prev, created]));
        loadGroupsMetadata(true);
      } else {
        if (!departmentId) return;
        if (isEmployee && !validTaskId) {
          setSendError('An assigned task is required to send messages in this conversation.');
          return;
        }

        const targetTaskId =
          conversationScope === 'task' && validTaskId
            ? validTaskId
            : isEmployee && validTaskId
              ? validTaskId
              : undefined;

        const created = await sendDepartmentMessageApi(complaintId, departmentId, {
          message: inputText.trim(),
          isInternal: true,
          messageType: 'internal_staff_note',
          taskId: targetTaskId,
          attachments: attachments.length > 0 ? attachments : undefined,
        });

        setInputText('');
        setAttachments([]);
        setShowAttachDrawer(false);
        setAttachmentUrlInput('');
        shouldScrollToBottomRef.current = true;
        setMessages((prev) => mergeUniqueChronological([...prev, created]));
      }
    } catch (err: any) {
      console.error('Failed to send internal message:', err);
      setSendError(err.message || 'Failed to send message. Check authorization.');
    } finally {
      setIsSending(false);
    }
  };

  const handleAddAttachment = (e: React.FormEvent) => {
    e.preventDefault();
    const url = attachmentUrlInput.trim();
    if (!url) return;
    if (!/^https?:\/\/[^\s]+$/i.test(url) && !url.startsWith('/uploads/')) {
      setSendError('Attachments must start with https://, http://, or /uploads/.');
      return;
    }
    setSendError(null);
    if (!attachments.includes(url)) {
      setAttachments((prev) => [...prev, url]);
      setAttachmentUrlInput('');
    }
  };

  const handleRemoveAttachment = (url: string) => {
    setAttachments((prev) => prev.filter((a) => a !== url));
  };

  const visibleMessages = activeMessages.filter((m) => {
    if (roleFilter === 'supervisor') return m.senderRole === 'department_supervisor';
    if (roleFilter === 'employee') return m.senderRole === 'department_employee';
    return true;
  });

  const supervisorMsgCount = activeMessages.filter(
    (m) => m.senderRole === 'department_supervisor'
  ).length;
  const employeeMsgCount = activeMessages.filter(
    (m) => m.senderRole === 'department_employee'
  ).length;

  const isInGroupListView = conversationScope === 'group' && !selectedGroup;
  const composerAllowed =
    conversationScope === 'group'
      ? Boolean(selectedGroup && !groupMsgsError && selectedGroup.status === 'active')
      : Boolean(departmentId && (!isEmployee || validTaskId));

  // Group eligible staff by department for supervisor group builder
  const staffByDept = (eligibleStaffData?.departments || []).map((dept) => ({
    ...dept,
    members: (eligibleStaffData?.eligibleStaff || []).filter(
      (s) => s.departmentId === dept.departmentId
    ),
  }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-2xl h-[92vh] max-h-[760px] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between gap-3 bg-gradient-to-r from-slate-900 to-slate-800 text-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center flex-shrink-0">
              {conversationScope === 'group' ? (
                <Users className="w-5 h-5" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-black tracking-tight text-white truncate">
                  {conversationScope === 'group' && selectedGroup
                    ? selectedGroup.groupName
                    : `Official Department Chat • ${departmentName}`}
                </h2>
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-400/30">
                  Internal Staff Only
                </span>
                {conversationScope !== 'group' && task?.status && (
                  <span className="text-[10px] font-mono uppercase font-bold px-2 py-0.5 rounded-full bg-white/15 text-slate-200">
                    {task.status}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-300 truncate mt-0.5">
                <span>
                  Ticket #{complaintId}{' '}
                  {conversationScope === 'group'
                    ? selectedGroup
                      ? `• Cross-Dept Group (${selectedGroup.participantCount} members)`
                      : '• Cross-Department Coordination'
                    : validTaskId
                      ? `• Task #${validTaskId}`
                      : '• Department Thread'}
                </span>
                <span className="text-[10px] text-slate-400 font-mono hidden sm:inline">
                  • Sync every 12s
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (conversationScope === 'group') {
                  if (selectedGroup?._id) {
                    loadGroupMessages(selectedGroup._id, {
                      silent: false,
                      forceScrollBottom: true,
                    });
                  } else {
                    loadGroupsMetadata(false);
                  }
                } else {
                  loadMessages({ silent: false, forceScrollBottom: true });
                }
              }}
              disabled={activeLoading || groupsLoading}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 transition"
              title="Refresh messages"
            >
              <RotateCcw
                className={`w-4 h-4 ${activeLoading || groupsLoading ? 'animate-spin' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 transition"
              title="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Conversation Scope & Role Filter Bar */}
        <div className="px-4 sm:px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 flex-wrap">
            {groupOnlyMode ? (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-[11px] font-bold">
                  <Users className="w-3 h-3" />
                  <span>Cross-Dept Group Chat ({groups.length})</span>
                </span>
                <span className="text-[11px] text-slate-500">
                  Group Member Access Only • Task/Dept threads require assigned task
                </span>
              </div>
            ) : (
              <div className="flex items-center p-0.5 rounded-xl bg-white border border-slate-200 shadow-2xs flex-wrap">
                {validTaskId && (
                  <button
                    type="button"
                    onClick={() => {
                      shouldScrollToBottomRef.current = true;
                      setConversationScope('task');
                      setSendError(null);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition flex items-center gap-1 ${
                      conversationScope === 'task'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Layers className="w-3 h-3" />
                    <span>Task #{validTaskId}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    shouldScrollToBottomRef.current = true;
                    setConversationScope('department');
                    setSendError(null);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition flex items-center gap-1 ${
                    conversationScope === 'department'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Building2 className="w-3 h-3" />
                  <span>
                    {isEmployee ? 'My Tasks + Dept Notes' : 'Department Thread'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    shouldScrollToBottomRef.current = true;
                    setConversationScope('group');
                    setSendError(null);
                    loadGroupsMetadata(false);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition flex items-center gap-1 ${
                    conversationScope === 'group'
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Users className="w-3 h-3" />
                  <span>Cross-Dept Group Chat ({groups.length})</span>
                </button>
              </div>
            )}

            {/* Role Filter (visible inside message streams) */}
            {!isInGroupListView && (
              <div className="flex items-center gap-1 pl-1">
                <Filter className="w-3 h-3 text-slate-400" />
                <button
                  type="button"
                  onClick={() => setRoleFilter('all')}
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold transition ${
                    roleFilter === 'all'
                      ? 'bg-slate-800 text-white'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  All ({activeMessages.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRoleFilter('supervisor')}
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold transition ${
                    roleFilter === 'supervisor'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white text-indigo-700 border border-indigo-200 hover:bg-indigo-50'
                  }`}
                >
                  Supervisors ({supervisorMsgCount})
                </button>
                <button
                  type="button"
                  onClick={() => setRoleFilter('employee')}
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold transition ${
                    roleFilter === 'employee'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white text-emerald-700 border border-emerald-200 hover:bg-emerald-50'
                  }`}
                >
                  Employees ({employeeMsgCount})
                </button>
              </div>
            )}
          </div>

          {conversationScope !== 'group' && task?.assignedEmployeeName && (
            <div className="text-[11px] text-slate-500">
              Assigned Staff:{' '}
              <span className="font-bold text-slate-800">{task.assignedEmployeeName}</span>
            </div>
          )}
        </div>

        {/* Selected Group Metadata & Participants Sub-bar */}
        {conversationScope === 'group' && selectedGroup && (
          <div className="px-4 sm:px-5 py-2.5 bg-emerald-50/70 border-b border-emerald-200 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedGroup(null);
                    setGroupMessages([]);
                    setGroupMsgsError(null);
                    setShowParticipantsBar(false);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-emerald-200 text-emerald-800 hover:bg-emerald-100 text-[11px] font-bold transition"
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>All Groups</span>
                </button>
                <div className="flex items-center gap-1 flex-wrap">
                  {selectedGroup.participatingDepartments?.map((dept) => (
                    <span
                      key={dept.departmentId}
                      className="px-2 py-0.5 rounded-full bg-white text-emerald-900 border border-emerald-300 text-[10px] font-bold"
                    >
                      {dept.departmentName}
                    </span>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowParticipantsBar((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 hover:text-emerald-950"
              >
                <Users className="w-3.5 h-3.5" />
                <span>
                  {selectedGroup.participantCount} Authorized Participants{' '}
                  {showParticipantsBar ? '▲' : '▼'}
                </span>
              </button>
            </div>

            {showParticipantsBar && (
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-emerald-200/70">
                {selectedGroup.participants?.map((p) => (
                  <span
                    key={p._id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-emerald-200 text-[10px] text-slate-700"
                  >
                    <span className="font-bold text-slate-900">{p.name}</span>
                    <span className="text-slate-400">•</span>
                    <span className="text-emerald-800 font-semibold">
                      {p.role === 'department_supervisor' ? 'Supervisor' : 'Employee'}
                    </span>
                    {p.departmentName && (
                      <span className="text-slate-500">({p.departmentName})</span>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Main Body: Either Group Directory/Creation OR Message Stream */}
        <div
          ref={scrollContainerRef}
          className="p-4 sm:p-5 flex-1 overflow-y-auto space-y-4 bg-slate-50/40"
        >
          {isInGroupListView ? (
            <div className="space-y-4">
              {/* Group Section Header + Supervisor Creation Trigger */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    Cross-Department Group Conversations
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Internal coordination threads across participating municipal departments on Ticket #{complaintId}.
                  </p>
                </div>

                {isSupervisor && eligibleStaffData?.isMultiDepartment && !isCreateGroupOpen && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsCreateGroupOpen(true);
                      setShowCreateConfirm(false);
                      setCreateGroupError(null);
                      if (user?.id && !selectedMemberIds.includes(user.id)) {
                        setSelectedMemberIds([user.id]);
                      }
                    }}
                    className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create Group</span>
                  </button>
                )}
              </div>

              {isSupervisor && eligibleStaffData && !eligibleStaffData.isMultiDepartment && (
                <div className="p-3.5 rounded-2xl bg-slate-100 border border-slate-200 text-xs text-slate-600 flex items-start gap-2.5">
                  <Building2 className="w-4 h-4 text-slate-500 mt-0.5 flex-shrink-0" />
                  <span>
                    Cross-department group creation activates when at least two departments are assigned to Ticket #{complaintId}. Use <strong>Department Thread</strong> or <strong>Task Thread</strong> for intra-department coordination.
                  </span>
                </div>
              )}

              {/* Supervisor-Only Group Creation Panel */}
              {isSupervisor && isCreateGroupOpen && eligibleStaffData?.isMultiDepartment && (
                <div className="p-4 rounded-2xl bg-white border-2 border-emerald-200 shadow-sm space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-emerald-700" />
                      <h4 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                        {showCreateConfirm
                          ? 'Confirm Cross-Department Group'
                          : 'New Internal Cross-Department Group'}
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreateGroupOpen(false);
                        setShowCreateConfirm(false);
                      }}
                      className="text-slate-400 hover:text-slate-600 p-1"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {!showCreateConfirm ? (
                    <form onSubmit={handlePrepareCreateConfirm} className="space-y-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Group Name *
                        </label>
                        <input
                          type="text"
                          value={newGroupName}
                          onChange={(e) => setNewGroupName(e.target.value)}
                          maxLength={120}
                          placeholder="e.g. Road & Water Joint Site Inspection"
                          className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                        />
                      </div>

                      <div className="space-y-2">
                        <span className="block text-[11px] font-bold text-slate-700">
                          Select Authorized Staff from Participating Departments:
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto pr-1">
                          {staffByDept.map((dept) => (
                            <div
                              key={dept.departmentId}
                              className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5"
                            >
                              <div className="text-[11px] font-extrabold text-slate-800 flex items-center justify-between">
                                <span className="truncate">{dept.departmentName}</span>
                                {dept.isPrimary && (
                                  <span className="text-[9px] px-1.5 py-0.2 bg-sky-100 text-sky-800 rounded font-bold">
                                    Primary
                                  </span>
                                )}
                              </div>
                              {dept.members.length === 0 ? (
                                <p className="text-[10px] text-slate-400 italic">
                                  No active staff found
                                </p>
                              ) : (
                                <div className="space-y-1">
                                  {dept.members.map((member) => {
                                    const isCreator = user?.id === member._id;
                                    const checked =
                                      isCreator || selectedMemberIds.includes(member._id);
                                    return (
                                      <label
                                        key={member._id}
                                        className={`flex items-center gap-2 p-1.5 rounded-lg text-[11px] cursor-pointer transition ${
                                          checked
                                            ? 'bg-emerald-50 border border-emerald-200 text-emerald-950'
                                            : 'bg-white border border-slate-200/70 text-slate-700 hover:bg-slate-100'
                                        }`}
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          disabled={isCreator}
                                          onChange={() => handleToggleMemberSelection(member._id)}
                                          className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                        />
                                        <div className="min-w-0 flex-1">
                                          <span className="font-bold block truncate">
                                            {member.name} {isCreator ? '(You)' : ''}
                                          </span>
                                          <span className="text-[10px] text-slate-500 block">
                                            {member.role === 'department_supervisor'
                                              ? 'Supervisor'
                                              : 'Field Employee'}
                                          </span>
                                        </div>
                                      </label>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>

                      {createGroupError && (
                        <div className="text-[11px] text-rose-600 font-medium flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>{createGroupError}</span>
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setIsCreateGroupOpen(false)}
                          className="px-3 py-1.5 text-xs font-bold text-slate-600 hover:text-slate-800"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition"
                        >
                          Review & Confirm
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="space-y-3 text-xs">
                      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1.5">
                        <p className="font-bold text-emerald-950">
                          Group: {newGroupName.trim()}
                        </p>
                        <p className="text-[11px] text-emerald-800">
                          Complaint Reference: Ticket #{complaintId} • Strictly Internal
                        </p>
                        <div className="flex flex-wrap gap-1 pt-1">
                          {(eligibleStaffData?.eligibleStaff || [])
                            .filter(
                              (s) => s._id === user?.id || selectedMemberIds.includes(s._id)
                            )
                            .map((s) => (
                              <span
                                key={s._id}
                                className="px-2 py-0.5 bg-white border border-emerald-200 rounded-md text-[10px] font-semibold text-slate-800"
                              >
                                {s.name} ({s.departmentName})
                              </span>
                            ))}
                        </div>
                      </div>

                      {createGroupError && (
                        <div className="text-[11px] text-rose-600 font-medium flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>{createGroupError}</span>
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowCreateConfirm(false)}
                          disabled={isCreatingGroup}
                          className="px-3 py-1.5 text-xs font-bold text-slate-600 hover:text-slate-900"
                        >
                          Back to Edit
                        </button>
                        <button
                          type="button"
                          onClick={handleConfirmCreateGroup}
                          disabled={isCreatingGroup}
                          className="px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            {isCreatingGroup ? 'Creating Group...' : 'Confirm & Create Group'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Group List */}
              {groupsLoading ? (
                <div className="space-y-2.5 animate-pulse">
                  <div className="h-20 rounded-2xl bg-slate-200" />
                  <div className="h-20 rounded-2xl bg-slate-100" />
                </div>
              ) : groupsError ? (
                <div className="p-6 text-center space-y-2">
                  <AlertCircle className="w-6 h-6 text-rose-600 mx-auto" />
                  <p className="text-xs text-rose-600 font-medium">{groupsError}</p>
                  <button
                    type="button"
                    onClick={() => loadGroupsMetadata(false)}
                    className="px-3 py-1 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-700"
                  >
                    Retry
                  </button>
                </div>
              ) : groups.length === 0 ? (
                <div className="py-10 px-6 text-center space-y-2.5 bg-white rounded-2xl border border-slate-200">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center mx-auto">
                    <Users className="w-5 h-5" />
                  </div>
                  <h4 className="text-sm font-black text-slate-900">
                    No Cross-Department Groups Yet
                  </h4>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    {isSupervisor
                      ? 'When multiple departments need to coordinate on this complaint, create a group above and select authorized staff members.'
                      : 'You are not currently a member of any cross-department group conversation for this ticket.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {groups.map((grp) => (
                    <button
                      key={grp._id}
                      type="button"
                      onClick={() => {
                        shouldScrollToBottomRef.current = true;
                        setSelectedGroup(grp);
                        setGroupMsgsError(null);
                      }}
                      className="w-full text-left p-4 rounded-2xl bg-white border border-slate-200 hover:border-emerald-400 hover:shadow-xs transition space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-black text-slate-900 truncate">
                              {grp.groupName}
                            </span>
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[9px] font-bold uppercase">
                              <Lock className="w-2.5 h-2.5" />
                              Internal
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5 font-mono">
                            Ticket #{grp.complaintId} • {grp.participantCount} Participants •{' '}
                            {grp.messageCount} Messages
                          </p>
                        </div>

                        {grp.lastMessageAt && (
                          <span className="text-[10px] text-slate-400 font-mono flex-shrink-0">
                            {formatDateTime(grp.lastMessageAt)}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {grp.participatingDepartments?.map((d) => (
                          <span
                            key={d.departmentId}
                            className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold"
                          >
                            {d.departmentName}
                          </span>
                        ))}
                      </div>

                      {grp.lastMessageSnippet && (
                        <p className="text-xs text-slate-600 truncate bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-100">
                          <strong className="text-slate-800">{grp.lastMessageByName}:</strong>{' '}
                          {grp.lastMessageSnippet}
                        </p>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : activeLoading ? (
            <div className="space-y-3 py-6 animate-pulse">
              <div className="flex items-start gap-2 max-w-sm">
                <div className="w-8 h-8 rounded-full bg-slate-200 flex-shrink-0" />
                <div className="w-64 h-16 rounded-2xl bg-slate-200" />
              </div>
              <div className="flex items-start gap-2 max-w-sm ml-auto justify-end">
                <div className="w-56 h-12 rounded-2xl bg-indigo-200" />
                <div className="w-8 h-8 rounded-full bg-indigo-300 flex-shrink-0" />
              </div>
            </div>
          ) : activeError ? (
            <div className="p-6 text-center space-y-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
                <AlertCircle className="w-5 h-5" />
              </div>
              <p className="text-xs text-rose-600 font-medium">{activeError}</p>
              <div className="flex items-center justify-center gap-2">
                {conversationScope === 'group' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedGroup(null);
                      setGroupMsgsError(null);
                      loadGroupsMetadata(false);
                    }}
                    className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg"
                  >
                    Back to Groups
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (conversationScope === 'group' && selectedGroup?._id) {
                      loadGroupMessages(selectedGroup._id, {
                        silent: false,
                        forceScrollBottom: true,
                      });
                    } else {
                      loadMessages({ silent: false, forceScrollBottom: true });
                    }
                  }}
                  className="px-3 py-1 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-lg shadow-2xs"
                >
                  Retry
                </button>
              </div>
            </div>
          ) : visibleMessages.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-3 max-w-md mx-auto">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 border border-amber-200 flex items-center justify-center mx-auto">
                {conversationScope === 'group' ? (
                  <Users className="w-6 h-6" />
                ) : (
                  <MessageSquare className="w-6 h-6" />
                )}
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-black text-slate-900">
                  {conversationScope === 'group'
                    ? 'No Cross-Department Group Messages Yet'
                    : 'No Internal Department Messages Yet'}
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {conversationScope === 'group' && selectedGroup
                    ? `Coordinate internally across ${selectedGroup.participatingDepartments?.map((d) => d.departmentName).join(', ')} inside "${selectedGroup.groupName}". Citizens never see these messages.`
                    : conversationScope === 'task' && validTaskId
                      ? `Start an internal conversation with ${departmentName} staff for Task #${validTaskId}. Citizens never see these messages.`
                      : `No internal messages recorded yet for Ticket #${complaintId} in ${departmentName}.`}
                </p>
              </div>
            </div>
          ) : (
            visibleMessages.map((msg) => {
              const isSupMsg = msg.senderRole === 'department_supervisor';
              const isEmpMsg = msg.senderRole === 'department_employee';
              const isAdminMsg = msg.senderRole === 'central_admin';
              const isHistoricCitizen = msg.senderRole === 'citizen';
              const isSelf = msg.senderId === user?.id;

              const bubbleClass = isHistoricCitizen
                ? 'bg-slate-100 border border-slate-300 text-slate-700 rounded-tl-xs'
                : isAdminMsg
                  ? 'bg-purple-50 border-2 border-purple-200 text-purple-950'
                  : isSupMsg
                    ? isSelf
                      ? 'bg-indigo-900 text-white rounded-tr-xs'
                      : 'bg-indigo-50 border border-indigo-200 text-indigo-950 rounded-tl-xs'
                    : isSelf
                      ? 'bg-slate-900 text-white rounded-tr-xs'
                      : 'bg-emerald-50 border border-emerald-200 text-emerald-950 rounded-tl-xs';

              const headerBorderClass =
                isSelf && (isSupMsg || isEmpMsg)
                  ? 'border-white/15 text-slate-300'
                  : isAdminMsg
                    ? 'border-purple-200 text-purple-800'
                    : isSupMsg
                      ? 'border-indigo-200 text-indigo-800'
                      : isEmpMsg
                        ? 'border-emerald-200 text-emerald-800'
                        : 'border-slate-200 text-slate-500';

              const roleLabel = isSupMsg
                ? 'Supervisor'
                : isEmpMsg
                  ? 'Field Employee'
                  : isAdminMsg
                    ? 'Central Admin Directive'
                    : 'Historical Citizen Record';

              return (
                <div
                  key={msg._id}
                  className={`flex items-start gap-2.5 ${
                    isSelf ? 'justify-end' : 'justify-start'
                  }`}
                >
                  {/* Left Avatar for Teammates / Other Departments / Admin */}
                  {!isSelf && (
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 text-xs font-bold border mt-0.5 ${
                        isAdminMsg
                          ? 'bg-purple-100 text-purple-700 border-purple-200'
                          : isSupMsg
                            ? 'bg-indigo-100 text-indigo-700 border-indigo-200'
                            : isEmpMsg
                              ? 'bg-emerald-100 text-emerald-700 border-emerald-200'
                              : 'bg-slate-200 text-slate-600 border-slate-300'
                      }`}
                      title={`${msg.senderName} (${roleLabel})`}
                    >
                      {isAdminMsg ? (
                        <Shield className="w-4 h-4" />
                      ) : isSupMsg ? (
                        <ShieldCheck className="w-4 h-4" />
                      ) : (
                        <User className="w-4 h-4" />
                      )}
                    </div>
                  )}

                  {/* Message Bubble */}
                  <div
                    className={`max-w-[88%] sm:max-w-md rounded-2xl p-3.5 shadow-2xs text-xs space-y-1.5 ${bubbleClass}`}
                  >
                    {/* Header bar */}
                    <div
                      className={`flex items-center justify-between gap-2 text-[10px] pb-1 border-b ${headerBorderClass}`}
                    >
                      <span className="font-bold flex items-center gap-1.5 truncate">
                        <Lock className="w-3 h-3 opacity-80 flex-shrink-0" />
                        <span className="truncate">
                          {msg.senderName} {isSelf ? '(You)' : ''}
                        </span>
                        <span
                          className={`px-1.5 py-0.2 rounded text-[9px] font-extrabold uppercase ${
                            isSelf && (isSupMsg || isEmpMsg)
                              ? 'bg-white/15 text-white'
                              : isAdminMsg
                                ? 'bg-purple-200/70 text-purple-900'
                                : isSupMsg
                                  ? 'bg-indigo-200/70 text-indigo-900'
                                  : isEmpMsg
                                    ? 'bg-emerald-200/70 text-emerald-900'
                                    : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {roleLabel}
                        </span>
                      </span>

                      <span className="flex-shrink-0 flex items-center gap-0.5 font-mono">
                        <Clock className="w-2.5 h-2.5 opacity-70" />
                        <span>{formatDateTime(msg.createdAt)}</span>
                      </span>
                    </div>

                    {/* Conversation Scope & Department Indicator */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {conversationScope === 'group' || msg.conversationType === 'group' ? (
                        <span
                          className={`inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded-md ${
                            isSelf && (isSupMsg || isEmpMsg)
                              ? 'bg-white/10 text-emerald-200 border border-white/15'
                              : 'bg-white/80 text-emerald-800 border border-emerald-200'
                          }`}
                        >
                          <Building2 className="w-2.5 h-2.5" />
                          <span>{msg.departmentName || 'Participating Dept'}</span>
                        </span>
                      ) : msg.taskId ? (
                        <span
                          className={`inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded-md ${
                            isSelf && (isSupMsg || isEmpMsg)
                              ? 'bg-white/10 text-slate-200 border border-white/15'
                              : 'bg-white/80 text-slate-700 border border-slate-200'
                          }`}
                        >
                          <Layers className="w-2.5 h-2.5" />
                          <span>Task #{msg.taskId}</span>
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded-md ${
                            isSelf && (isSupMsg || isEmpMsg)
                              ? 'bg-white/10 text-slate-200 border border-white/15'
                              : 'bg-white/80 text-indigo-700 border border-indigo-200'
                          }`}
                        >
                          <Building2 className="w-2.5 h-2.5" />
                          <span>Department-Wide</span>
                        </span>
                      )}
                    </div>

                    {/* Message Body */}
                    <p className="whitespace-pre-wrap leading-relaxed text-xs">
                      {msg.message}
                    </p>

                    {/* Attachments */}
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="pt-2 flex flex-wrap gap-2">
                        {msg.attachments.map((att, idx) => (
                          <a
                            key={idx}
                            href={att}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-lg border transition ${
                              isSelf && (isSupMsg || isEmpMsg)
                                ? 'bg-white/10 text-white border-white/20 hover:bg-white/20'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            <Paperclip className="w-3 h-3" />
                            <span className="truncate max-w-[150px]">
                              Attachment {idx + 1}
                            </span>
                            <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Right Avatar for Self */}
                  {isSelf && (
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 text-xs font-bold shadow-2xs mt-0.5 ${
                        isSupMsg
                          ? 'bg-indigo-900 text-white'
                          : 'bg-slate-900 text-white'
                      }`}
                      title={msg.senderName}
                    >
                      {isSupMsg ? (
                        <ShieldCheck className="w-4 h-4" />
                      ) : (
                        <Building2 className="w-4 h-4" />
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Strictly Internal Composer (shown when in an active conversation) */}
        {!isInGroupListView && (
          <div className="p-4 border-t border-slate-200 bg-white space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-900 border border-amber-200 font-bold">
                <Lock className="w-3 h-3 text-amber-600" />
                <span>
                  {conversationScope === 'group' && selectedGroup
                    ? `Internal Group Message • ${selectedGroup.groupName}`
                    : conversationScope === 'task' && validTaskId
                      ? `Internal Department Message • Task #${validTaskId}`
                      : `Internal Department Message • ${departmentName} Thread`}
                </span>
              </span>

              <span className="text-[10px] text-slate-400 font-mono hidden sm:inline">
                Hidden from Citizens
              </span>
            </div>

            {/* Attachments Chips */}
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pb-1">
                {attachments.map((url, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 bg-slate-100 text-slate-700 border border-slate-200 rounded-lg"
                  >
                    <Paperclip className="w-3 h-3" />
                    <span className="truncate max-w-[180px]">{url}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveAttachment(url)}
                      className="hover:text-rose-600 transition"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Attachment URL Input Drawer */}
            {showAttachDrawer && (
              <form onSubmit={handleAddAttachment} className="flex items-center gap-2 pb-1">
                <input
                  type="url"
                  value={attachmentUrlInput}
                  onChange={(e) => setAttachmentUrlInput(e.target.value)}
                  placeholder="Paste proof photo or internal document URL (https://...)"
                  className="flex-1 px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
                <button
                  type="submit"
                  disabled={!attachmentUrlInput.trim()}
                  className="px-3 py-1.5 bg-slate-900 text-white rounded-xl text-xs font-bold disabled:opacity-50"
                >
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => setShowAttachDrawer(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </form>
            )}

            {/* Input Textarea Form */}
            <form onSubmit={handleSendMessage} className="space-y-2">
              <textarea
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    handleSendMessage(e);
                  }
                }}
                maxLength={3000}
                placeholder={
                  conversationScope === 'group' && selectedGroup
                    ? `Coordinate internally with ${selectedGroup.participatingDepartments?.map((d) => d.departmentName).join(' & ')}... (Ctrl+Enter to send)`
                    : isSupervisor
                      ? `Send internal instruction or clarification to ${departmentName} team... (Ctrl+Enter to send)`
                      : `Reply internally to ${departmentName} supervisor with site findings or updates... (Ctrl+Enter to send)`
                }
                rows={2}
                disabled={isSending || !composerAllowed}
                className="w-full px-3.5 py-2.5 bg-amber-50/40 border border-amber-300 text-slate-900 rounded-2xl text-xs sm:text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 resize-none transition disabled:opacity-50"
              />

              {/* Error Message */}
              {sendError && (
                <div className="text-[11px] text-rose-600 font-medium flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>{sendError}</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!composerAllowed}
                    onClick={() => setShowAttachDrawer((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-xl border text-xs font-medium transition flex items-center gap-1.5 disabled:opacity-50 ${
                      showAttachDrawer || attachments.length > 0
                        ? 'bg-amber-50 text-amber-800 border-amber-300'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Attach Reference</span>
                  </button>
                  <span className="text-[10px] text-slate-400 font-mono">
                    {inputText.length} / 3000
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={!inputText.trim() || isSending || !composerAllowed}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-md disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {isSending ? (
                    <>
                      <RotateCcw className="w-3.5 h-3.5 animate-spin" />
                      <span>Sending...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5 text-amber-400" />
                      <span>
                        {conversationScope === 'group'
                          ? 'Send Group Message'
                          : 'Send Internal Message'}
                      </span>
                      <Send className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
