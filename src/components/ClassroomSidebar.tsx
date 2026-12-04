import { useState } from 'react';
import {
  Bell,
  Hand,
  MessageSquare,
  Send,
  UserPlus,
  Users,
} from 'lucide-react';
import type { ChatMessage, MemberPublic, StreamAlert, UserRole } from '../types.ts';
import { HoldRoleButton } from './HoldRoleButton.tsx';

interface ClassroomSidebarProps {
  activeTab: 'chat' | 'members' | 'alerts';
  onTabChange: (tab: 'chat' | 'members' | 'alerts') => void;
  currentMember: MemberPublic;
  members: MemberPublic[];
  chat: ChatMessage[];
  alerts: StreamAlert[];
  unreadAlerts: number;
  onSendChat: (text: string) => void;
  onToggleHand: () => void;
  onSwitchMemberRole: (targetMemberId: string, newRole: UserRole) => void;
  onAddMember: (payload: { name: string; phone: string; role: UserRole }) => Promise<string | null>;
}

export function ClassroomSidebar({
  activeTab,
  onTabChange,
  currentMember,
  members,
  chat,
  alerts,
  unreadAlerts,
  onSendChat,
  onToggleHand,
  onSwitchMemberRole,
  onAddMember,
}: ClassroomSidebarProps) {
  const [chatInput, setChatInput] = useState('');
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('student');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const isActingAdmin = currentMember.activeRole === 'admin';

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed) return;
    onSendChat(trimmed);
    setChatInput('');
  };

  const handleAddMemberSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    setAdding(true);
    const err = await onAddMember({ name: newName, phone: newPhone, role: newRole });
    setAdding(false);
    if (err) {
      setAddError(err);
    } else {
      setNewName('');
      setNewPhone('');
      setNewRole('student');
    }
  };

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <aside className="bg-white border border-slate-200 rounded-xl flex flex-col h-[640px] lg:h-[calc(100vh-11rem)] min-h-[520px]">
      {/* Segmented Tabs */}
      <div className="p-2 border-b border-slate-200">
        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => onTabChange('chat')}
            className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'chat'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 shrink-0" />
            <span>Chat ({chat.length})</span>
          </button>
          <button
            type="button"
            onClick={() => onTabChange('members')}
            className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'members'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5 shrink-0" />
            <span>Members ({members.length})</span>
          </button>
          <button
            type="button"
            onClick={() => onTabChange('alerts')}
            className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'alerts'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Bell className="w-3.5 h-3.5 shrink-0" />
            <span>
              Alerts{unreadAlerts > 0 ? ` (${unreadAlerts})` : ` (${alerts.length})`}
            </span>
          </button>
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'chat' && (
        <>
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {chat.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4">
                <MessageSquare className="w-8 h-8 text-slate-300 mb-2" />
                <p className="text-sm font-medium text-slate-700">Live Study Discussion</p>
                <p className="text-xs text-slate-500 mt-1">
                  Ask doubts, answer presenter questions, or raise your hand during the stream.
                </p>
              </div>
            ) : (
              chat.map((msg) => {
                const roleLabel = msg.senderIsOwner
                  ? 'Me'
                  : msg.senderRole === 'admin'
                    ? 'Admin'
                    : 'Student';
                return (
                  <div key={msg.id} className="space-y-0.5">
                    <div className="flex items-center gap-1.5 text-xs text-slate-500">
                      <span className="font-semibold text-slate-900">{msg.senderName}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          msg.senderRole === 'admin' ? 'font-medium text-blue-700' : 'text-slate-600'
                        }
                      >
                        {roleLabel}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatTime(msg.createdAt)}</span>
                    </div>
                    <p className="text-sm text-slate-800 leading-relaxed break-words">{msg.text}</p>
                  </div>
                );
              })
            )}
          </div>

          <div className="p-3 border-t border-slate-200 space-y-2.5">
            {currentMember.activeRole === 'student' && (
              <button
                type="button"
                onClick={onToggleHand}
                className={`w-full py-2 px-3 text-xs font-medium rounded-lg border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  currentMember.handRaised
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Hand className="w-3.5 h-3.5" />
                <span>{currentMember.handRaised ? 'Hand Raised (Click to Lower)' : 'Raise Hand'}</span>
              </button>
            )}
            <form onSubmit={handleChatSubmit} className="flex items-center gap-2">
              <input
                type="text"
                maxLength={500}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Write a class message…"
                className="flex-1 px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
              />
              <button
                type="submit"
                aria-label="Send message"
                className="p-2.5 text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors cursor-pointer shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </>
      )}

      {activeTab === 'members' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {isActingAdmin && (
            <form onSubmit={handleAddMemberSubmit} className="pb-4 border-b border-slate-200 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <UserPlus className="w-3.5 h-3.5 text-blue-600" />
                <span>Add Member to Alert Roster</span>
              </div>
              {addError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">
                  {addError}
                </p>
              )}
              <input
                type="text"
                required
                minLength={2}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Member full name"
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <div className="flex gap-2">
                <input
                  type="tel"
                  required
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="Phone number"
                  className="flex-1 px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                />
                <select
                  aria-label="Member role"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="student">Student</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={adding}
                className="w-full py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                {adding ? 'Adding…' : 'Add to Classroom'}
              </button>
            </form>
          )}

          <div className="divide-y divide-slate-100">
            {members.map((m) => {
              const roleText = m.isOwner
                ? m.activeRole === 'admin'
                  ? 'Me (Host)'
                  : 'Me (Previewing Student)'
                : m.activeRole === 'admin'
                  ? 'Admin'
                  : 'Student';

              return (
                <div key={m.id} className="py-3 first:pt-0 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {m.name}
                        {m.id === currentMember.id ? ' (You)' : ''}
                      </p>
                      <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                        {roleText} · {m.maskedPhone} · {m.online ? 'Online' : 'Offline'}
                      </p>
                    </div>
                    {m.handRaised && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-800 shrink-0">
                        <Hand className="w-3.5 h-3.5" />
                        Hand Raised
                      </span>
                    )}
                  </div>

                  {isActingAdmin && !m.isOwner && (
                    <HoldRoleButton
                      currentRole={m.activeRole}
                      compact={true}
                      onSwitchComplete={() =>
                        onSwitchMemberRole(m.id, m.activeRole === 'admin' ? 'student' : 'admin')
                      }
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === 'alerts' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {alerts.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-4">
              <Bell className="w-8 h-8 text-slate-300 mb-2" />
              <p className="text-sm font-medium text-slate-700">No Stream Alerts Yet</p>
              <p className="text-xs text-slate-500 mt-1">
                When Me or an Admin starts a stream, the broadcast message delivered to all members appears here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {alerts.map((a) => (
                <div key={a.id} className="py-3 first:pt-0 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-slate-900">{a.title}</span>
                    <span className="font-mono tabular-nums">{formatTime(a.createdAt)}</span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">{a.message}</p>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    Recipients: {a.recipientSummary.totalMembers} total ·{' '}
                    {a.recipientSummary.includesMe ? 'Includes Me · ' : ''}
                    {a.recipientSummary.adminCount} Admin(s) · {a.recipientSummary.studentCount} Student(s)
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
