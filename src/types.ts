export type UserRole = 'admin' | 'student';

export type StageMode = 'whiteboard' | 'code' | 'camera';

export interface MemberPublic {
  id: string;
  name: string;
  maskedPhone: string;
  baseRole: UserRole;
  activeRole: UserRole;
  isOwner: boolean;
  handRaised: boolean;
  online: boolean;
  verifiedAt: string;
}

export interface StreamState {
  isLive: boolean;
  title: string;
  subject: string;
  track: string;
  stageMode: StageMode;
  startedAt: number | null;
  startedById: string | null;
  startedByName: string | null;
  startedByLabel: string | null;
  cameraActive: boolean;
  micActive: boolean;
  screenActive: boolean;
  slideIndex: number;
}

export interface StreamAlert {
  id: string;
  type: 'stream_started' | 'stream_stopped' | 'role_changed' | 'system';
  title: string;
  message: string;
  senderName: string;
  senderRoleLabel: string;
  createdAt: number;
  recipientSummary: {
    totalMembers: number;
    includesMe: boolean;
    adminCount: number;
    studentCount: number;
    recipientLabels: string[];
  };
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  senderIsOwner: boolean;
  text: string;
  createdAt: number;
}

export interface BoardStroke {
  id: string;
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}

export interface LiveCodeState {
  language: 'javascript' | 'python-pseudocode';
  title: string;
  code: string;
  output: string;
  updatedAt: number;
}

export interface PollOption {
  id: string;
  text: string;
  votes: number;
}

export interface LivePoll {
  id: string;
  question: string;
  options: PollOption[];
  isOpen: boolean;
  createdBy: string;
  createdAt: number;
  totalVotes: number;
  votedMemberIds: string[];
}

export interface ClassroomSnapshot {
  stream: StreamState;
  members: MemberPublic[];
  alerts: StreamAlert[];
  chat: ChatMessage[];
  strokes: BoardStroke[];
  codeState: LiveCodeState;
  poll: LivePoll | null;
}
