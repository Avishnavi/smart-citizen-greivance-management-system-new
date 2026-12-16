import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { AdminSupervisorThreadSummary, AdminSupervisorMessage } from '../../types';
import {
  fetchAdminSupervisorThreadsApi,
  fetchAdminSupervisorMessagesApi,
  sendAdminSupervisorMessageApi,
} from '../../services/adminCommunicationService';
import { formatDateTime } from '../../utils/dateUtils';
import { useAuth } from '../../context/AuthContext';
import {
  Lock,
  Send,
  RotateCcw,
  AlertCircle,
  Shield,
  ShieldCheck,
  Building2,
  Clock,
  Paperclip,
  ExternalLink,
  X,
  Search,
  CheckCheck,
  Tag,
} from 'lucide-react';

interface AdminSupervisorChatPanelProps {
  mode: 'admin' | 'supervisor';
  initialDepartmentName?: string | null;
  initialComplaintRef?: string | null;
  onUnreadCountChange?: (totalUnread: number) => void;
}

const POLL_INTERVAL_MS = 12000;

function mergeChronological(incoming: AdminSupervisorMessage[]): AdminSupervisorMessage[] {
  const seen = new Map<string, AdminSupervisorMessage>();
  for (const m of incoming) {
    if (m && m._id) seen.set(m._id, m);
  }
  return Array.from(seen.values()).sort((a, b) => {
    const tA = new Date(a.createdAt).getTime();
    const tB = new Date(b.createdAt).getTime();
    if (tA !== tB) return tA - tB;
    return a._id.localeCompare(b._id);
  });
}

export const AdminSupervisorChatPanel: React.FC<AdminSupervisorChatPanelProps> = ({
  mode,
  initialDepartmentName,
  initialComplaintRef,
  onUnreadCountChange,
}) => {
  const { user } = useAuth();

  const [threads, setThreads] = useState<AdminSupervisorThreadSummary[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Selected 1-to-1 peer
  const [selectedThreadKey, setSelectedThreadKey] = useState<string>('');
  const [messages, setMessages] = useState<AdminSupervisorMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);

  // Composer state
  const [inputText, setInputText] = useState('');
  const [complaintRef, setComplaintRef] = useState(initialComplaintRef || '');
  const [attachments, setAttachments] = useState<string[]>([]);
  const [showAttachDrawer, setShowAttachDrawer] = useState(false);
  const [attachmentUrlInput, setAttachmentUrlInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  // Polling, scroll preservation & unmount safety refs
  const isMountedRef = useRef(true);
  const isFetchingRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const shouldScrollToBottomRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (initialComplaintRef) {
      setComplaintRef(initialComplaintRef);
    }
  }, [initialComplaintRef]);

  const getThreadKey = useCallback(
    (t: AdminSupervisorThreadSummary) =>
      mode === 'admin' ? t.supervisorId || '' : t.adminId || '',
    [mode]
  );

  const loadThreads = useCallback(
    async (silent = false) => {
      if (!silent) {
        setThreadsLoading(true);
        setThreadsError(null);
      }
      try {
        const list = await fetchAdminSupervisorThreadsApi();
        if (!isMountedRef.current) return;
        setThreads(list);
        setThreadsError(null);

        const totalUnread = list.reduce((sum, item) => sum + (item.unreadCount || 0), 0);
        if (onUnreadCountChange) onUnreadCountChange(totalUnread);

        setSelectedThreadKey((prev) => {
          if (initialDepartmentName && mode === 'admin') {
            const deptMatch = list.find(
              (t) =>
                (t.departmentName || '').toLowerCase() === initialDepartmentName.toLowerCase()
            );
            if (deptMatch?.supervisorId) return deptMatch.supervisorId;
          }
          if (prev && list.some((t) => getThreadKey(t) === prev)) {
            return prev;
          }
          return list.length > 0 ? getThreadKey(list[0]) : '';
        });
      } catch (err: any) {
        if (!isMountedRef.current) return;
        if (!silent) {
          setThreadsError(err.message || 'Could not load Admin–Supervisor channels.');
        }
      } finally {
        if (!silent && isMountedRef.current) {
          setThreadsLoading(false);
        }
      }
    },
    [mode, initialDepartmentName, getThreadKey, onUnreadCountChange]
  );

  const selectedThread = threads.find((t) => getThreadKey(t) === selectedThreadKey) || null;
  const activeSupervisorId = mode === 'admin' ? selectedThreadKey : user?.id || '';
  const activeAdminId = mode === 'supervisor' ? selectedThreadKey : undefined;

  const isNearBottom = (): boolean => {
    const el = scrollContainerRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 90;
  };

  const loadMessages = useCallback(
    async (options: { silent?: boolean; forceScrollBottom?: boolean } = {}) => {
      if (!activeSupervisorId || (mode === 'supervisor' && !activeAdminId)) return;
      if (isFetchingRef.current) return;

      isFetchingRef.current = true;
      const { silent = false, forceScrollBottom = false } = options;
      const wasNearBottom = forceScrollBottom || isNearBottom();

      if (!silent) {
        setMessagesLoading(true);
        setMessagesError(null);
      }

      try {
        const list = await fetchAdminSupervisorMessagesApi(activeSupervisorId, {
          adminId: activeAdminId,
          markRead: true,
        });
        if (!isMountedRef.current) return;
        shouldScrollToBottomRef.current = wasNearBottom;
        setMessages(mergeChronological(list));
        setMessagesError(null);

        // Clear local unread indicator for active thread cleanly outside state updater
        setThreads((prev) =>
          prev.map((t) =>
            getThreadKey(t) === selectedThreadKey ? { ...t, unreadCount: 0 } : t
          )
        );
      } catch (err: any) {
        if (!isMountedRef.current) return;
        if (!silent) {
          setMessagesError(err.message || 'Could not load messages for this channel.');
        }
      } finally {
        isFetchingRef.current = false;
        if (!silent && isMountedRef.current) {
          setMessagesLoading(false);
        }
      }
    },
    [activeSupervisorId, activeAdminId, mode, selectedThreadKey, getThreadKey]
  );

  useEffect(() => {
    if (onUnreadCountChange) {
      onUnreadCountChange(threads.reduce((sum, item) => sum + (item.unreadCount || 0), 0));
    }
  }, [threads, onUnreadCountChange]);

  useEffect(() => {
    loadThreads(false);
  }, [loadThreads]);

  useEffect(() => {
    if (!activeSupervisorId || (mode === 'supervisor' && !activeAdminId)) {
      setMessages([]);
      return;
    }

    let cancelled = false;
    loadMessages({ silent: false, forceScrollBottom: true });

    const intervalId = window.setInterval(() => {
      if (cancelled) return;
      loadMessages({ silent: true, forceScrollBottom: false });
      loadThreads(true);
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [activeSupervisorId, activeAdminId, mode, loadMessages, loadThreads]);

  useEffect(() => {
    if (shouldScrollToBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      shouldScrollToBottomRef.current = false;
    }
  }, [messages]);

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

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || isSending || !activeSupervisorId) return;

    setIsSending(true);
    setSendError(null);

    try {
      const created = await sendAdminSupervisorMessageApi(activeSupervisorId, {
        message: inputText.trim(),
        complaintId: complaintRef.trim() || undefined,
        adminId: activeAdminId,
        attachments: attachments.length > 0 ? attachments : undefined,
      });
      if (!isMountedRef.current) return;

      setInputText('');
      setAttachments([]);
      setShowAttachDrawer(false);
      setAttachmentUrlInput('');
      shouldScrollToBottomRef.current = true;
      setMessages((prev) => mergeChronological([...prev, created]));
      loadThreads(true);
    } catch (err: any) {
      if (!isMountedRef.current) return;
      setSendError(err.message || 'Failed to send internal administrative message.');
    } finally {
      if (isMountedRef.current) setIsSending(false);
    }
  };

  const filteredThreads = threads.filter((t) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      (t.name || t.adminName || '').toLowerCase().includes(q) ||
      (t.departmentName || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden flex flex-col">
      {/* Banner Header */}
      <div className="p-4 sm:p-5 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-400/30 text-amber-300 flex items-center justify-center flex-shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm sm:text-base font-black tracking-tight">
                Admin–Supervisor Communication — Internal Only
              </h2>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-400/30">
                1-to-1 Private Channel
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              {mode === 'admin'
                ? 'Private supervisory channel with individual Department Supervisors. Citizens and field employees have zero access.'
                : 'Direct internal channel with Municipal Central Admin. Isolated from field employee and citizen views.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            loadThreads(false);
            loadMessages({ silent: false, forceScrollBottom: true });
          }}
          disabled={threadsLoading || messagesLoading}
          className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-slate-200 inline-flex items-center gap-1.5 transition"
        >
          <RotateCcw
            className={`w-3.5 h-3.5 ${threadsLoading || messagesLoading ? 'animate-spin' : ''}`}
          />
          <span>Sync</span>
        </button>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[540px] max-h-[680px]">
        {/* Left List: Supervisors (Admin view) or Central Admin contacts (Supervisor view) */}
        <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/70 flex flex-col overflow-hidden">
          <div className="p-3 border-b border-slate-200 bg-white">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  mode === 'admin' ? 'Search supervisor or department...' : 'Filter admin...'
                }
                className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70">
            {threadsLoading ? (
              <div className="p-4 space-y-3 animate-pulse">
                <div className="h-14 bg-slate-200 rounded-2xl" />
                <div className="h-14 bg-slate-100 rounded-2xl" />
              </div>
            ) : threadsError ? (
              <div className="p-6 text-center space-y-2 text-xs text-rose-600">
                <AlertCircle className="w-5 h-5 mx-auto" />
                <p>{threadsError}</p>
              </div>
            ) : filteredThreads.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                {mode === 'admin'
                  ? 'No active department supervisors found.'
                  : 'No active Central Admin accounts found.'}
              </div>
            ) : (
              filteredThreads.map((t) => {
                const key = getThreadKey(t);
                const isSelected = key === selectedThreadKey;
                const displayName = mode === 'admin' ? t.name : t.adminName;
                const subtitle =
                  mode === 'admin'
                    ? t.departmentName || 'Department'
                    : t.adminDesignation || 'Central Admin';

                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      shouldScrollToBottomRef.current = true;
                      setSelectedThreadKey(key);
                      setSendError(null);
                    }}
                    className={`w-full text-left p-3.5 transition flex items-start justify-between gap-2 cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-50/90 border-l-4 border-l-indigo-600'
                        : 'hover:bg-white'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs text-slate-900 truncate">
                          {displayName}
                        </span>
                        {t.unreadCount > 0 && (
                          <span className="px-1.5 py-0.5 text-[10px] font-extrabold bg-rose-600 text-white rounded-full">
                            {t.unreadCount}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 text-[11px] font-semibold text-indigo-700 truncate">
                        {mode === 'admin' ? (
                          <Building2 className="w-3 h-3 flex-shrink-0" />
                        ) : (
                          <Shield className="w-3 h-3 flex-shrink-0" />
                        )}
                        <span className="truncate">{subtitle}</span>
                      </div>

                      {t.lastMessageSnippet && (
                        <p className="text-[11px] text-slate-500 truncate">
                          {t.lastMessageSnippet}
                        </p>
                      )}
                    </div>

                    {t.lastMessageAt && (
                      <span className="text-[10px] text-slate-400 font-mono flex-shrink-0">
                        {new Date(t.lastMessageAt).toLocaleDateString()}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Panel: 1-to-1 Message History & Composer */}
        <div className="lg:col-span-8 flex flex-col overflow-hidden bg-white">
          {selectedThread ? (
            <>
              {/* Active Peer Header */}
              <div className="px-4 sm:px-5 py-3 border-b border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-700 border border-indigo-200 flex items-center justify-center flex-shrink-0">
                    {mode === 'admin' ? (
                      <ShieldCheck className="w-4 h-4" />
                    ) : (
                      <Shield className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-xs sm:text-sm font-black text-slate-900 truncate">
                      {mode === 'admin' ? selectedThread.name : selectedThread.adminName}
                    </h3>
                    <p className="text-[11px] text-slate-500 truncate">
                      {mode === 'admin'
                        ? `${selectedThread.departmentName} • ${selectedThread.designation || 'Supervisor'}`
                        : selectedThread.adminDesignation || 'Central Administrator'}
                    </p>
                  </div>
                </div>

                <span className="text-[10px] font-mono text-slate-400">
                  Auto-sync 12s • Internal Only
                </span>
              </div>

              {/* Chronological Messages */}
              <div
                ref={scrollContainerRef}
                className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5 bg-slate-50/40"
              >
                {messagesLoading ? (
                  <div className="space-y-3 animate-pulse">
                    <div className="h-14 w-64 bg-slate-200 rounded-2xl" />
                    <div className="h-14 w-64 bg-indigo-100 rounded-2xl ml-auto" />
                  </div>
                ) : messagesError ? (
                  <div className="p-6 text-center space-y-2">
                    <AlertCircle className="w-6 h-6 text-rose-600 mx-auto" />
                    <p className="text-xs text-rose-600 font-medium">{messagesError}</p>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="py-14 text-center space-y-2 max-w-md mx-auto">
                    <Lock className="w-8 h-8 text-amber-500 mx-auto" />
                    <h4 className="text-sm font-black text-slate-900">
                      Start Private Administrative Thread
                    </h4>
                    <p className="text-xs text-slate-500">
                      Send internal follow-ups, pending grievance directives, or department escalations directly to{' '}
                      <strong>
                        {mode === 'admin' ? selectedThread.name : selectedThread.adminName}
                      </strong>
                      .
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isSelf = msg.senderId === user?.id;
                    const isAdminMsg = msg.senderRole === 'central_admin';

                    return (
                      <div
                        key={msg._id}
                        className={`flex items-start gap-2.5 ${
                          isSelf ? 'justify-end' : 'justify-start'
                        }`}
                      >
                        <div
                          className={`max-w-[88%] sm:max-w-lg rounded-2xl p-3.5 text-xs space-y-1.5 shadow-2xs ${
                            isSelf
                              ? 'bg-slate-900 text-white rounded-tr-xs'
                              : isAdminMsg
                                ? 'bg-indigo-50 border border-indigo-200 text-indigo-950 rounded-tl-xs'
                                : 'bg-white border border-slate-200 text-slate-800 rounded-tl-xs'
                          }`}
                        >
                          <div
                            className={`flex items-center justify-between gap-3 text-[10px] pb-1 border-b ${
                              isSelf
                                ? 'border-white/15 text-slate-300'
                                : 'border-slate-200/70 text-slate-500'
                            }`}
                          >
                            <span className="font-bold flex items-center gap-1.5 truncate">
                              <Lock className="w-3 h-3 opacity-75 flex-shrink-0" />
                              <span>
                                {msg.senderName} {isSelf ? '(You)' : ''}
                              </span>
                              <span
                                className={`px-1.5 rounded text-[9px] uppercase font-extrabold ${
                                  isSelf
                                    ? 'bg-white/15 text-white'
                                    : isAdminMsg
                                      ? 'bg-indigo-200/80 text-indigo-900'
                                      : 'bg-amber-100 text-amber-900'
                                }`}
                              >
                                {isAdminMsg ? 'Central Admin' : 'Supervisor'}
                              </span>
                            </span>
                            <span className="font-mono flex items-center gap-1 flex-shrink-0">
                              <Clock className="w-2.5 h-2.5 opacity-70" />
                              <span>{formatDateTime(msg.createdAt)}</span>
                            </span>
                          </div>

                          {msg.complaintId && (
                            <div
                              className={`inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded-md ${
                                isSelf
                                  ? 'bg-white/10 text-amber-200 border border-white/15'
                                  : 'bg-amber-50 text-amber-900 border border-amber-200'
                              }`}
                            >
                              <Tag className="w-2.5 h-2.5" />
                              <span>Complaint Ref: #{msg.complaintId}</span>
                            </div>
                          )}

                          <p className="whitespace-pre-wrap leading-relaxed text-xs">
                            {msg.message}
                          </p>

                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="pt-1 flex flex-wrap gap-1.5">
                              {msg.attachments.map((att, idx) => (
                                <a
                                  key={idx}
                                  href={att}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-lg border ${
                                    isSelf
                                      ? 'bg-white/10 text-white border-white/20'
                                      : 'bg-slate-50 text-slate-700 border-slate-200'
                                  }`}
                                >
                                  <Paperclip className="w-3 h-3" />
                                  <span>Attachment {idx + 1}</span>
                                  <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                                </a>
                              ))}
                            </div>
                          )}

                          {isSelf && (
                            <div className="flex items-center justify-end gap-1 text-[9px] text-slate-400 font-mono">
                              <CheckCheck className="w-3 h-3" />
                              <span>
                                {(isAdminMsg ? msg.readBySupervisor : msg.readByAdmin)
                                  ? 'Read'
                                  : 'Delivered'}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer */}
              <div className="p-4 border-t border-slate-200 bg-white space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-900 border border-amber-200 text-[11px] font-bold">
                    <Lock className="w-3 h-3 text-amber-600" />
                    <span>Internal Admin–Supervisor Message</span>
                  </span>

                  <div className="flex items-center gap-1.5">
                    <Tag className="w-3 h-3 text-slate-400" />
                    <input
                      type="text"
                      value={complaintRef}
                      onChange={(e) => setComplaintRef(e.target.value)}
                      placeholder="Optional Ticket # (e.g. CMP-...)"
                      className="px-2.5 py-1 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-lg w-48 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </div>
                </div>

                {attachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {attachments.map((url, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 bg-slate-100 text-slate-700 border border-slate-200 rounded-lg"
                      >
                        <Paperclip className="w-3 h-3" />
                        <span className="truncate max-w-[180px]">{url}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((a) => a !== url))
                          }
                          className="hover:text-rose-600"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {showAttachDrawer && (
                  <form onSubmit={handleAddAttachment} className="flex items-center gap-2">
                    <input
                      type="url"
                      value={attachmentUrlInput}
                      onChange={(e) => setAttachmentUrlInput(e.target.value)}
                      placeholder="Paste internal memo or proof URL (https://...)"
                      className="flex-1 px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none"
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
                    rows={2}
                    maxLength={3000}
                    disabled={isSending}
                    placeholder={
                      mode === 'admin'
                        ? `Write private message to ${selectedThread.name} (${selectedThread.departmentName})... (Ctrl+Enter to send)`
                        : `Reply privately to ${selectedThread.adminName}... (Ctrl+Enter to send)`
                    }
                    className="w-full px-3.5 py-2.5 bg-amber-50/40 border border-amber-300 text-slate-900 rounded-2xl text-xs sm:text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 resize-none"
                  />

                  {sendError && (
                    <div className="text-[11px] text-rose-600 font-medium flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>{sendError}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAttachDrawer((v) => !v)}
                        className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1.5"
                      >
                        <Paperclip className="w-3.5 h-3.5" />
                        <span>Attach URL</span>
                      </button>
                      <span className="text-[10px] text-slate-400 font-mono">
                        {inputText.length} / 3000
                      </span>
                    </div>

                    <button
                      type="submit"
                      disabled={!inputText.trim() || isSending}
                      className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-40 cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5 text-amber-400" />
                      <span>{isSending ? 'Sending...' : 'Send Internal Message'}</span>
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </form>
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-center text-xs text-slate-400">
              Select a conversation from the left panel to view internal messages.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
