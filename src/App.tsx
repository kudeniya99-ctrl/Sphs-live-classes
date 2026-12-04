import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, LogOut, Radio, X } from 'lucide-react';
import type {
  BoardStroke,
  ChatMessage,
  ClassroomSnapshot,
  LiveCodeState,
  LivePoll,
  MemberPublic,
  StageMode,
  StreamAlert,
  StreamState,
  UserRole,
} from './types.ts';
import { OtpAuthScreen } from './components/OtpAuthScreen.tsx';
import { HoldRoleButton } from './components/HoldRoleButton.tsx';
import { LiveStage } from './components/LiveStage.tsx';
import { ClassroomSidebar } from './components/ClassroomSidebar.tsx';
import { UpgradeAdminModal } from './components/UpgradeAdminModal.tsx';

const EMPTY_STREAM: StreamState = {
  isLive: false,
  title: 'Quadratic Functions & Logic Loops',
  subject: 'Mathematics & Coding',
  track: 'CuriousJr STEM Track · Grade 7–10',
  stageMode: 'whiteboard',
  startedAt: null,
  startedById: null,
  startedByName: null,
  startedByLabel: null,
  cameraActive: false,
  micActive: false,
  screenActive: false,
  slideIndex: 0,
};

const EMPTY_CODE: LiveCodeState = {
  language: 'javascript',
  title: 'Lesson 04 · Binary Search Step Visualizer',
  code: '',
  output: '',
  updatedAt: 0,
};

export default function App() {
  // Auth token strictly in React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [member, setMember] = useState<MemberPublic | null>(null);

  const [stream, setStream] = useState<StreamState>(EMPTY_STREAM);
  const [members, setMembers] = useState<MemberPublic[]>([]);
  const [alerts, setAlerts] = useState<StreamAlert[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [strokes, setStrokes] = useState<BoardStroke[]>([]);
  const [codeState, setCodeState] = useState<LiveCodeState>(EMPTY_CODE);
  const [poll, setPoll] = useState<LivePoll | null>(null);
  const [remoteMediaFrame, setRemoteMediaFrame] = useState<string | null>(null);

  const [sidebarTab, setSidebarTab] = useState<'chat' | 'members' | 'alerts'>('chat');
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [liveBannerAlert, setLiveBannerAlert] = useState<StreamAlert | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [streamActionLoading, setStreamActionLoading] = useState(false);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const memberIdRef = useRef<string | null>(null);
  const sidebarTabRef = useRef<'chat' | 'members' | 'alerts'>('chat');

  useEffect(() => {
    memberIdRef.current = member?.id ?? null;
  }, [member]);

  useEffect(() => {
    sidebarTabRef.current = sidebarTab;
    if (sidebarTab === 'alerts') {
      setUnreadAlerts(0);
    }
  }, [sidebarTab]);

  const applySnapshot = useCallback((snap: ClassroomSnapshot) => {
    setStream(snap.stream);
    setMembers(snap.members);
    setAlerts(snap.alerts);
    setChat(snap.chat);
    setStrokes(snap.strokes);
    setCodeState(snap.codeState);
    setPoll(snap.poll);

    const currentId = memberIdRef.current;
    if (currentId) {
      const updatedMe = snap.members.find((m) => m.id === currentId);
      if (updatedMe) setMember(updatedMe);
    }
  }, []);

  const connectWebSocket = useCallback(
    (authToken: string) => {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(authToken)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as { event: string; payload: any };
          switch (msg.event) {
            case 'init': {
              if (msg.payload?.member) setMember(msg.payload.member);
              if (msg.payload?.snapshot) applySnapshot(msg.payload.snapshot);
              if (msg.payload?.latestMediaFrame !== undefined) {
                setRemoteMediaFrame(msg.payload.latestMediaFrame);
              }
              break;
            }
            case 'members:sync': {
              const list = msg.payload as MemberPublic[];
              setMembers(list);
              if (memberIdRef.current) {
                const mine = list.find((m) => m.id === memberIdRef.current);
                if (mine) setMember(mine);
              }
              break;
            }
            case 'stream:sync': {
              setStream(msg.payload as StreamState);
              break;
            }
            case 'stream:started': {
              const { stream: nextStream, alert } = msg.payload as {
                stream: StreamState;
                alert: StreamAlert;
              };
              setStream(nextStream);
              setAlerts((prev) =>
                prev.some((a) => a.id === alert.id) ? prev : [alert, ...prev]
              );
              setLiveBannerAlert(alert);
              if (sidebarTabRef.current !== 'alerts') {
                setUnreadAlerts((c) => c + 1);
              }
              break;
            }
            case 'stream:stopped': {
              const { stream: nextStream, alert } = msg.payload as {
                stream: StreamState;
                alert: StreamAlert;
              };
              setStream(nextStream);
              setRemoteMediaFrame(null);
              setAlerts((prev) =>
                prev.some((a) => a.id === alert.id) ? prev : [alert, ...prev]
              );
              setLiveBannerAlert(alert);
              if (sidebarTabRef.current !== 'alerts') {
                setUnreadAlerts((c) => c + 1);
              }
              break;
            }
            case 'alert:created': {
              const alert = msg.payload as StreamAlert;
              setAlerts((prev) =>
                prev.some((a) => a.id === alert.id) ? prev : [alert, ...prev]
              );
              if (sidebarTabRef.current !== 'alerts') {
                setUnreadAlerts((c) => c + 1);
              }
              break;
            }
            case 'chat:created': {
              const entry = msg.payload as ChatMessage;
              setChat((prev) => (prev.some((c) => c.id === entry.id) ? prev : [...prev, entry]));
              break;
            }
            case 'board:stroke': {
              const stroke = msg.payload as BoardStroke;
              setStrokes((prev) =>
                prev.some((s) => s.id === stroke.id) ? prev : [...prev, stroke]
              );
              break;
            }
            case 'board:cleared': {
              setStrokes([]);
              break;
            }
            case 'code:sync': {
              setCodeState(msg.payload as LiveCodeState);
              break;
            }
            case 'media:frame': {
              setRemoteMediaFrame(msg.payload as string | null);
              break;
            }
            case 'poll:sync': {
              setPoll(msg.payload as LivePoll);
              break;
            }
            default:
              break;
          }
        } catch {
          // Ignore invalid socket frame
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws && authToken) {
          reconnectTimerRef.current = window.setTimeout(() => {
            connectWebSocket(authToken);
          }, 2000);
        }
      };
    },
    [applySnapshot]
  );

  useEffect(() => {
    if (!token) return;
    connectWebSocket(token);
    return () => {
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        const current = wsRef.current;
        wsRef.current = null;
        current.close();
      }
    };
  }, [token, connectWebSocket]);

  const emitWs = (event: string, payload: unknown) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ event, payload }));
    }
  };

  const handleAuthenticated = (payload: {
    token: string;
    member: MemberPublic;
    snapshot: ClassroomSnapshot;
  }) => {
    memberIdRef.current = payload.member.id;
    setToken(payload.token);
    setMember(payload.member);
    applySnapshot(payload.snapshot);
  };

  const handleLogout = async () => {
    if (token) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Ignore network errors on logout
      }
    }
    if (wsRef.current) {
      const current = wsRef.current;
      wsRef.current = null;
      current.close();
    }
    setToken(null);
    setMember(null);
    setLiveBannerAlert(null);
    setActionError(null);
  };

  const handleHoldSelfRoleSwitch = async () => {
    if (!token || !member) return;
    setActionError(null);
    try {
      const res = await fetch('/api/roles/toggle-self', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.status === 403 && data.requiresVerification) {
        setShowUpgradeModal(true);
        return;
      }
      if (!res.ok) {
        setActionError(data.error || 'Unable to switch role.');
        return;
      }
      setMember(data.member);
    } catch {
      setActionError('Network error while switching role.');
    }
  };

  const handleSwitchMemberRole = async (targetMemberId: string, newRole: UserRole) => {
    if (!token) return;
    setActionError(null);
    try {
      const res = await fetch('/api/roles/member', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ targetMemberId, newRole }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error || 'Could not update member role.');
      }
    } catch {
      setActionError('Network error updating member role.');
    }
  };

  const handleAddMember = async (payload: {
    name: string;
    phone: string;
    role: UserRole;
  }): Promise<string | null> => {
    if (!token) return 'Not authenticated';
    try {
      const res = await fetch('/api/members/add', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'Failed to add member.';
      return null;
    } catch {
      return 'Network error adding member.';
    }
  };

  const handleUpdateStreamConfig = async (patch: Partial<StreamState>) => {
    if (!token) return;
    try {
      await fetch('/api/stream/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(patch),
      });
    } catch {
      setActionError('Failed to update stream configuration.');
    }
  };

  const handleStartStream = async (config: {
    title: string;
    subject: string;
    track: string;
    stageMode: StageMode;
  }) => {
    if (!token) return;
    setActionError(null);
    setStreamActionLoading(true);
    try {
      const res = await fetch('/api/stream/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(config),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error || 'Could not start stream.');
      }
    } catch {
      setActionError('Network error starting stream.');
    } finally {
      setStreamActionLoading(false);
    }
  };

  const handleStopStream = async () => {
    if (!token) return;
    setActionError(null);
    setStreamActionLoading(true);
    try {
      const res = await fetch('/api/stream/stop', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error || 'Could not stop stream.');
      }
    } catch {
      setActionError('Network error stopping stream.');
    } finally {
      setStreamActionLoading(false);
    }
  };

  if (!token || !member) {
    return <OtpAuthScreen onAuthenticated={handleAuthenticated} />;
  }

  const identityLabel = member.isOwner
    ? member.activeRole === 'admin'
      ? 'Me (Host)'
      : 'Me (Student Preview)'
    : member.activeRole === 'admin'
      ? 'Admin'
      : 'Student';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 zones */}
      <header className="border-b border-slate-200 bg-white sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            sphs online classes®
          </span>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setSidebarTab('chat')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sidebarTab === 'chat' ? 'text-slate-900 underline underline-offset-4' : ''
              }`}
            >
              Classroom
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab('members')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sidebarTab === 'members' ? 'text-slate-900 underline underline-offset-4' : ''
              }`}
            >
              Members
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab('alerts')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sidebarTab === 'alerts' ? 'text-slate-900 underline underline-offset-4' : ''
              }`}
            >
              Stream Alerts
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Workspace Control Strip (Role Info + Hold 8 Switcher) */}
      <div className="border-b border-slate-200 bg-white/80">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="font-semibold text-slate-900">{member.name}</span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-blue-700">{identityLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{member.maskedPhone}</span>
          </div>

          <HoldRoleButton
            currentRole={member.activeRole}
            onSwitchComplete={() => void handleHoldSelfRoleSwitch()}
            enableKey8Hold={true}
            labelOverride={
              member.activeRole === 'admin'
                ? 'Hold 8 to Switch to Student'
                : 'Hold 8 to Switch to Admin'
            }
          />
        </div>
      </div>

      {/* Live Stream Broadcast Banner (delivered to all members with Admin & Me) */}
      {liveBannerAlert && (
        <div className="bg-blue-600 text-white">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2.5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 min-w-0 text-xs sm:text-sm">
              {liveBannerAlert.type === 'stream_started' ? (
                <Radio className="w-4 h-4 shrink-0" />
              ) : (
                <Bell className="w-4 h-4 shrink-0" />
              )}
              <p className="truncate font-medium">
                {liveBannerAlert.message}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSidebarTab('alerts')}
                className="px-2.5 py-1 text-xs font-semibold bg-white/15 hover:bg-white/25 rounded transition-colors whitespace-nowrap cursor-pointer"
              >
                View Recipients
              </button>
              <button
                type="button"
                onClick={() => setLiveBannerAlert(null)}
                aria-label="Dismiss notification"
                className="p-1 hover:bg-white/15 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {actionError && (
        <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 pt-4">
          <div
            role="alert"
            className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800 flex items-center justify-between gap-2"
          >
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-red-700 font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Two-Zone Classroom Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-8">
            <LiveStage
              member={member}
              stream={stream}
              strokes={strokes}
              codeState={codeState}
              poll={poll}
              remoteMediaFrame={remoteMediaFrame}
              streamActionLoading={streamActionLoading}
              onUpdateConfig={(patch) => void handleUpdateStreamConfig(patch)}
              onStartStream={(cfg) => void handleStartStream(cfg)}
              onStopStream={() => void handleStopStream()}
              onSendStroke={(stroke) => emitWs('board:stroke', { stroke })}
              onClearBoard={() => emitWs('board:clear', {})}
              onUpdateCode={(next) => emitWs('code:update', next)}
              onMediaStatus={(status) => emitWs('media:status', status)}
              onSendMediaFrame={(frame) => emitWs('media:frame', { frame })}
              onCreatePoll={(question, options) => emitWs('poll:create', { question, options })}
              onVotePoll={(optionId) => emitWs('poll:vote', { optionId })}
              onClosePoll={() => emitWs('poll:close', {})}
            />
          </section>

          <section className="lg:col-span-4">
            <ClassroomSidebar
              activeTab={sidebarTab}
              onTabChange={setSidebarTab}
              currentMember={member}
              members={members}
              chat={chat}
              alerts={alerts}
              unreadAlerts={unreadAlerts}
              onSendChat={(text) => emitWs('chat:send', { text })}
              onToggleHand={() => emitWs('hand:toggle', {})}
              onSwitchMemberRole={(id, role) => void handleSwitchMemberRole(id, role)}
              onAddMember={handleAddMember}
            />
          </section>
        </div>
      </main>

      {showUpgradeModal && (
        <UpgradeAdminModal
          member={member}
          token={token}
          onClose={() => setShowUpgradeModal(false)}
          onUpgraded={(updated) => setMember(updated)}
        />
      )}
    </div>
  );
}
