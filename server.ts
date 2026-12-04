import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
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
} from './src/types.ts';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;

const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const OTP_SECRET =
  process.env.OTP_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

interface InternalMember extends MemberPublic {
  phone: string;
}

interface OtpChallenge {
  phone: string;
  otpHash: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
}

interface SessionPayload {
  memberId: string;
  sid: string;
  iat: number;
  exp: number;
}

interface AuthedRequest extends Request {
  authMember?: InternalMember;
  authSessionId?: string;
}

// Server-authoritative state
const membersById = new Map<string, InternalMember>();
const memberIdByPhone = new Map<string, string>();
const otpChallenges = new Map<string, OtpChallenge>();
const otpRateByIp = new Map<string, { count: number; resetAt: number }>();
const activeSessionIds = new Set<string>();
const wsClients = new Map<WebSocket, { memberId: string; sid: string }>();

let claimedAdminSalt: string | null = null;
let claimedAdminHash: string | null = null;
let ownerMemberId: string | null = null;

const streamState: StreamState = {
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

let latestMediaFrame: string | null = null;
const alertsHistory: StreamAlert[] = [];
const chatHistory: ChatMessage[] = [];
let boardStrokes: BoardStroke[] = [];
let activePoll: LivePoll | null = null;
const pollVotesByMember = new Map<string, string>();

const codeState: LiveCodeState = {
  language: 'javascript',
  title: 'Lesson 04 · Binary Search Step Visualizer',
  code: `function findTarget(nums, target) {\n  let low = 0;\n  let high = nums.length - 1;\n  let steps = 0;\n\n  while (low <= high) {\n    steps++;\n    const mid = Math.floor((low + high) / 2);\n    if (nums[mid] === target) {\n      return { index: mid, steps };\n    }\n    if (nums[mid] < target) low = mid + 1;\n    else high = mid - 1;\n  }\n  return { index: -1, steps };\n}\n\nconst scores = [12, 19, 27, 34, 48, 56, 71, 89];\nconsole.log(findTarget(scores, 56));`,
  output: 'Result: { index: 5, steps: 2 } · Found 56 in 2 comparisons',
  updatedAt: Date.now(),
};

function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  return hasPlus ? `+${digits}` : digits;
}

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) return '••••';
  return `${phone.startsWith('+') ? '+' : ''}••••••${digits.slice(-4)}`;
}

function toPublicMember(m: InternalMember): MemberPublic {
  return {
    id: m.id,
    name: m.name,
    maskedPhone: m.maskedPhone,
    baseRole: m.baseRole,
    activeRole: m.activeRole,
    isOwner: m.isOwner,
    handRaised: m.handRaised,
    online: m.online,
    verifiedAt: m.verifiedAt,
  };
}

function hmacSha256(secret: string, data: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

function safeEqualHex(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function safeEqualSecret(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function verifyAdminPasscode(passcode: string): boolean {
  const envKey = process.env.ADMIN_ACCESS_KEY?.trim();
  if (envKey) {
    return safeEqualSecret(passcode, envKey);
  }
  if (!claimedAdminHash || !claimedAdminSalt) return false;
  const derived = crypto.scryptSync(passcode, claimedAdminSalt, 64).toString('hex');
  return safeEqualHex(derived, claimedAdminHash);
}

function hasAdminPasscodeConfigured(): boolean {
  return Boolean(process.env.ADMIN_ACCESS_KEY?.trim() || claimedAdminHash);
}

function issueSessionToken(memberId: string): { token: string; sid: string } {
  const sid = crypto.randomUUID();
  activeSessionIds.add(sid);
  const payload: SessionPayload = {
    memberId,
    sid,
    iat: Date.now(),
    exp: Date.now() + 12 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return { token: `${encoded}.${sig}`, sid };
}

function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.memberId || !parsed.sid || parsed.exp < Date.now()) return null;
    if (!activeSessionIds.has(parsed.sid)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Session expired or invalid' });
    return;
  }
  const member = membersById.get(session.memberId);
  if (!member) {
    res.status(401).json({ error: 'Member account not found' });
    return;
  }
  req.authMember = member;
  req.authSessionId = session.sid;
  next();
}

function isActingAdminOrMe(member: InternalMember): boolean {
  return member.activeRole === 'admin';
}

function buildSnapshot(): ClassroomSnapshot {
  const members = Array.from(membersById.values())
    .map(toPublicMember)
    .sort((a, b) => {
      if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
      if (a.activeRole !== b.activeRole) return a.activeRole === 'admin' ? -1 : 1;
      if (a.online !== b.online) return a.online ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

  return {
    stream: { ...streamState },
    members,
    alerts: alertsHistory.slice(0, 40),
    chat: chatHistory.slice(-100),
    strokes: boardStrokes.slice(-500),
    codeState: { ...codeState },
    poll: activePoll ? { ...activePoll } : null,
  };
}

function broadcastEvent(event: string, payload: unknown): void {
  const msg = JSON.stringify({ event, payload });
  for (const [socket] of wsClients.entries()) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(msg);
    }
  }
}

function computeRecipientSummary() {
  const all = Array.from(membersById.values());
  const admins = all.filter((m) => m.activeRole === 'admin' && !m.isOwner);
  const students = all.filter((m) => m.activeRole === 'student');
  const hasMe = all.some((m) => m.isOwner);
  const labels = all.map((m) => {
    const tag = m.isOwner ? 'Me' : m.activeRole === 'admin' ? 'Admin' : 'Student';
    return `${m.name} (${tag})`;
  });
  return {
    totalMembers: all.length,
    includesMe: hasMe,
    adminCount: admins.length + (hasMe ? 1 : 0),
    studentCount: students.length,
    recipientLabels: labels,
  };
}

function refreshOnlineFlags(): void {
  const onlineIds = new Set<string>();
  for (const meta of wsClients.values()) {
    onlineIds.add(meta.memberId);
  }
  for (const member of membersById.values()) {
    member.online = onlineIds.has(member.id);
  }
}

async function sendTwilioSms(to: string, body: string): Promise<boolean> {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  const from = process.env.TWILIO_FROM_NUMBER?.trim();
  if (!sid || !token || !from) return false;

  const form = new URLSearchParams({ To: to, From: from, Body: body });
  const auth = Buffer.from(`${sid}:${token}`).toString('base64');
  const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });
  if (!resp.ok) {
    throw new Error(`SMS provider returned ${resp.status}`);
  }
  return true;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/auth/status', (_req: Request, res: Response) => {
    const smsConfigured = Boolean(
      process.env.TWILIO_ACCOUNT_SID?.trim() &&
        process.env.TWILIO_AUTH_TOKEN?.trim() &&
        process.env.TWILIO_FROM_NUMBER?.trim()
    );
    res.json({
      adminKeyConfigured: hasAdminPasscodeConfigured(),
      envAdminKeyLocked: Boolean(process.env.ADMIN_ACCESS_KEY?.trim()),
      ownerClaimed: Boolean(ownerMemberId),
      smsConfigured,
      streamIsLive: streamState.isLive,
      memberCount: membersById.size,
    });
  });

  app.post('/api/auth/send-otp', async (req: Request, res: Response) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const phone = normalizePhone(req.body?.phone);
    const requestedRole: UserRole = req.body?.requestedRole === 'admin' ? 'admin' : 'student';

    if (name.length < 2 || name.length > 60) {
      res.status(400).json({ error: 'Please enter your full name (2 to 60 characters).' });
      return;
    }
    if (!phone) {
      res.status(400).json({ error: 'Please enter a valid 10 to 15 digit phone number.' });
      return;
    }

    const ip = req.ip || 'unknown';
    const now = Date.now();
    const ipState = otpRateByIp.get(ip);
    if (ipState && now < ipState.resetAt) {
      if (ipState.count >= 12) {
        res.status(429).json({ error: 'Too many OTP requests. Please wait a few minutes.' });
        return;
      }
      ipState.count += 1;
    } else {
      otpRateByIp.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    }

    const existingChallenge = otpChallenges.get(phone);
    if (existingChallenge && now - existingChallenge.lastSentAt < 10_000) {
      res.status(429).json({ error: 'Please wait a few seconds before requesting a new OTP.' });
      return;
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = hmacSha256(OTP_SECRET, `${phone}:${otp}`);
    otpChallenges.set(phone, {
      phone,
      otpHash,
      expiresAt: now + 5 * 60 * 1000,
      attempts: 0,
      lastSentAt: now,
    });

    try {
      const sentViaTwilio = await sendTwilioSms(
        phone,
        `sphs online classes® verification code for ${name} (${requestedRole}): ${otp}. Expires in 5 minutes.`
      );
      if (sentViaTwilio) {
        res.json({
          ok: true,
          deliveryMode: 'sms',
          maskedPhone: maskPhone(phone),
          expiresInSeconds: 300,
        });
        return;
      }
    } catch (err) {
      console.error('Twilio SMS error:', err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'Unable to dispatch SMS OTP. Check SMS provider settings.' });
      return;
    }

    res.json({
      ok: true,
      deliveryMode: 'preview',
      previewOtp: otp,
      maskedPhone: maskPhone(phone),
      expiresInSeconds: 300,
    });
  });

  app.post('/api/auth/verify-otp', (req: Request, res: Response) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const phone = normalizePhone(req.body?.phone);
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
    const requestedRole: UserRole = req.body?.requestedRole === 'admin' ? 'admin' : 'student';
    const adminPasscode =
      typeof req.body?.adminPasscode === 'string' ? req.body.adminPasscode.trim() : '';

    if (name.length < 2 || name.length > 60) {
      res.status(400).json({ error: 'Full name must be 2 to 60 characters.' });
      return;
    }
    if (!phone) {
      res.status(400).json({ error: 'Invalid phone number.' });
      return;
    }
    if (!/^\d{6}$/.test(otp)) {
      res.status(400).json({ error: 'Enter the 6-digit OTP code.' });
      return;
    }

    const challenge = otpChallenges.get(phone);
    if (!challenge) {
      res.status(400).json({ error: 'No active OTP found for this number. Please send a new OTP.' });
      return;
    }
    if (Date.now() > challenge.expiresAt) {
      otpChallenges.delete(phone);
      res.status(400).json({ error: 'OTP expired. Please request a fresh code.' });
      return;
    }
    if (challenge.attempts >= 5) {
      otpChallenges.delete(phone);
      res.status(429).json({ error: 'Too many invalid OTP attempts. Request a new OTP.' });
      return;
    }

    const providedHash = hmacSha256(OTP_SECRET, `${phone}:${otp}`);
    if (!safeEqualHex(providedHash, challenge.otpHash)) {
      challenge.attempts += 1;
      res.status(401).json({
        error: `Incorrect OTP code. ${Math.max(0, 5 - challenge.attempts)} attempts remaining.`,
      });
      return;
    }

    // Check Admin authorization before consuming OTP
    let isClaimingOwner = false;
    if (requestedRole === 'admin') {
      if (hasAdminPasscodeConfigured()) {
        if (!adminPasscode || !verifyAdminPasscode(adminPasscode)) {
          res.status(403).json({ error: 'Invalid Classroom Admin Key.' });
          return;
        }
      } else {
        if (adminPasscode.length < 4) {
          res.status(400).json({
            error: 'First-run Admin setup requires a Classroom Admin Key (at least 4 characters).',
          });
          return;
        }
        claimedAdminSalt = crypto.randomBytes(16).toString('hex');
        claimedAdminHash = crypto.scryptSync(adminPasscode, claimedAdminSalt, 64).toString('hex');
        isClaimingOwner = true;
      }
    }

    otpChallenges.delete(phone);

    const existingId = memberIdByPhone.get(phone);
    let member: InternalMember;
    if (existingId && membersById.has(existingId)) {
      member = membersById.get(existingId)!;
      member.name = name;
      member.baseRole = requestedRole === 'admin' || member.isOwner ? 'admin' : 'student';
      member.activeRole = requestedRole;
      member.verifiedAt = new Date().toISOString();
    } else {
      const shouldBeOwner = isClaimingOwner || (requestedRole === 'admin' && !ownerMemberId);
      const id = crypto.randomUUID();
      member = {
        id,
        name,
        phone,
        maskedPhone: maskPhone(phone),
        baseRole: requestedRole,
        activeRole: requestedRole,
        isOwner: shouldBeOwner,
        handRaised: false,
        online: false,
        verifiedAt: new Date().toISOString(),
      };
      if (shouldBeOwner) {
        ownerMemberId = id;
      }
      membersById.set(id, member);
      memberIdByPhone.set(phone, id);
    }

    const { token } = issueSessionToken(member.id);
    broadcastEvent('members:sync', buildSnapshot().members);

    res.json({
      token,
      member: toPublicMember(member),
      adminKeyConfigured: hasAdminPasscodeConfigured(),
      snapshot: buildSnapshot(),
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({
      member: toPublicMember(req.authMember!),
      snapshot: buildSnapshot(),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
    if (req.authSessionId) {
      activeSessionIds.delete(req.authSessionId);
      for (const [socket, meta] of wsClients.entries()) {
        if (meta.sid === req.authSessionId) {
          wsClients.delete(socket);
          socket.close();
        }
      }
    }
    refreshOnlineFlags();
    broadcastEvent('members:sync', buildSnapshot().members);
    res.json({ ok: true });
  });

  // Hold '8' / Hold button: Toggle own view between Admin and Student (for authorized Admins/Me)
  app.post('/api/roles/toggle-self', requireAuth, (req: AuthedRequest, res: Response) => {
    const member = req.authMember!;
    if (member.baseRole !== 'admin' && !member.isOwner) {
      res.status(403).json({
        error: 'Identity verification with Classroom Admin Key is required to switch to Admin.',
        requiresVerification: true,
      });
      return;
    }

    const nextRole: UserRole = member.activeRole === 'admin' ? 'student' : 'admin';
    member.activeRole = nextRole;
    if (nextRole === 'admin') {
      member.handRaised = false;
    }

    const notice: StreamAlert = {
      id: crypto.randomUUID(),
      type: 'role_changed',
      title: 'Role Mode Switched',
      message: `${member.name}${member.isOwner ? ' (Me)' : ''} held role switch to ${nextRole === 'admin' ? 'Admin' : 'Student'} view.`,
      senderName: member.name,
      senderRoleLabel: member.isOwner ? 'Me (Host)' : nextRole === 'admin' ? 'Admin' : 'Student',
      createdAt: Date.now(),
      recipientSummary: computeRecipientSummary(),
    };
    alertsHistory.unshift(notice);
    if (alertsHistory.length > 50) alertsHistory.pop();

    broadcastEvent('members:sync', buildSnapshot().members);
    broadcastEvent('alert:created', notice);

    res.json({ member: toPublicMember(member) });
  });

  // Verified upgrade from Student to Admin via Hold '8' + Admin Key + OTP
  app.post('/api/roles/upgrade-to-admin', requireAuth, (req: AuthedRequest, res: Response) => {
    const member = req.authMember!;
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
    const adminPasscode =
      typeof req.body?.adminPasscode === 'string' ? req.body.adminPasscode.trim() : '';

    if (!/^\d{6}$/.test(otp)) {
      res.status(400).json({ error: 'Enter the 6-digit OTP sent to your phone.' });
      return;
    }
    const challenge = otpChallenges.get(member.phone);
    if (!challenge || Date.now() > challenge.expiresAt) {
      res.status(400).json({ error: 'OTP missing or expired. Request a new code.' });
      return;
    }
    if (!safeEqualHex(hmacSha256(OTP_SECRET, `${member.phone}:${otp}`), challenge.otpHash)) {
      challenge.attempts += 1;
      res.status(401).json({ error: 'Incorrect OTP code.' });
      return;
    }

    if (hasAdminPasscodeConfigured()) {
      if (!adminPasscode || !verifyAdminPasscode(adminPasscode)) {
        res.status(403).json({ error: 'Invalid Classroom Admin Key.' });
        return;
      }
    } else {
      if (adminPasscode.length < 4) {
        res.status(400).json({ error: 'Set a Classroom Admin Key (at least 4 characters).' });
        return;
      }
      claimedAdminSalt = crypto.randomBytes(16).toString('hex');
      claimedAdminHash = crypto.scryptSync(adminPasscode, claimedAdminSalt, 64).toString('hex');
      if (!ownerMemberId) {
        member.isOwner = true;
        ownerMemberId = member.id;
      }
    }

    otpChallenges.delete(member.phone);
    member.baseRole = 'admin';
    member.activeRole = 'admin';
    member.handRaised = false;

    const notice: StreamAlert = {
      id: crypto.randomUUID(),
      type: 'role_changed',
      title: 'Admin Role Verified',
      message: `${member.name} verified identity via OTP and switched to Admin.`,
      senderName: member.name,
      senderRoleLabel: member.isOwner ? 'Me (Host)' : 'Admin',
      createdAt: Date.now(),
      recipientSummary: computeRecipientSummary(),
    };
    alertsHistory.unshift(notice);
    broadcastEvent('members:sync', buildSnapshot().members);
    broadcastEvent('alert:created', notice);

    res.json({ member: toPublicMember(member) });
  });

  // Admin / Me holds to switch another member's role between Admin and Student
  app.post('/api/roles/member', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.authMember!;
    if (!isActingAdminOrMe(actor)) {
      res.status(403).json({ error: 'Only Me (Host) or Admins can change member roles.' });
      return;
    }

    const targetId = typeof req.body?.targetMemberId === 'string' ? req.body.targetMemberId : '';
    const newRole: UserRole = req.body?.newRole === 'admin' ? 'admin' : 'student';
    const target = membersById.get(targetId);

    if (!target) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    if (target.isOwner && newRole === 'student') {
      res.status(400).json({ error: 'Primary Host (Me) retains Admin ownership; use self-preview to view as Student.' });
      return;
    }

    target.baseRole = newRole;
    target.activeRole = newRole;
    if (newRole === 'admin') {
      target.handRaised = false;
    }

    const notice: StreamAlert = {
      id: crypto.randomUUID(),
      type: 'role_changed',
      title: 'Member Role Updated',
      message: `${actor.name} switched ${target.name} to ${newRole === 'admin' ? 'Admin' : 'Student'}.`,
      senderName: actor.name,
      senderRoleLabel: actor.isOwner ? 'Me (Host)' : 'Admin',
      createdAt: Date.now(),
      recipientSummary: computeRecipientSummary(),
    };
    alertsHistory.unshift(notice);
    if (alertsHistory.length > 50) alertsHistory.pop();

    broadcastEvent('members:sync', buildSnapshot().members);
    broadcastEvent('alert:created', notice);

    res.json({ member: toPublicMember(target) });
  });

  // Admin / Me can pre-register members so stream alerts include all class members
  app.post('/api/members/add', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.authMember!;
    if (!isActingAdminOrMe(actor)) {
      res.status(403).json({ error: 'Only Me (Host) or Admins can add members.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const phone = normalizePhone(req.body?.phone);
    const role: UserRole = req.body?.role === 'admin' ? 'admin' : 'student';

    if (name.length < 2 || name.length > 60) {
      res.status(400).json({ error: 'Member name must be 2 to 60 characters.' });
      return;
    }
    if (!phone) {
      res.status(400).json({ error: 'Enter a valid 10 to 15 digit phone number.' });
      return;
    }
    if (memberIdByPhone.has(phone)) {
      res.status(409).json({ error: 'A member with this phone number is already registered.' });
      return;
    }

    const id = crypto.randomUUID();
    const member: InternalMember = {
      id,
      name,
      phone,
      maskedPhone: maskPhone(phone),
      baseRole: role,
      activeRole: role,
      isOwner: false,
      handRaised: false,
      online: false,
      verifiedAt: new Date().toISOString(),
    };
    membersById.set(id, member);
    memberIdByPhone.set(phone, id);

    broadcastEvent('members:sync', buildSnapshot().members);
    res.status(201).json({ member: toPublicMember(member) });
  });

  // Stream Setup & Start/Stop (Strictly Me & Admin ONLY)
  app.post('/api/stream/config', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.authMember!;
    if (!isActingAdminOrMe(actor)) {
      res.status(403).json({ error: 'Only Me (Host) and Admins can configure stream setup.' });
      return;
    }

    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
      streamState.title = req.body.title.trim().slice(0, 100);
    }
    if (typeof req.body?.subject === 'string' && req.body.subject.trim()) {
      streamState.subject = req.body.subject.trim().slice(0, 60);
    }
    if (typeof req.body?.track === 'string' && req.body.track.trim()) {
      streamState.track = req.body.track.trim().slice(0, 80);
    }
    const mode = req.body?.stageMode;
    if (mode === 'whiteboard' || mode === 'code' || mode === 'camera') {
      streamState.stageMode = mode as StageMode;
    }
    if (typeof req.body?.slideIndex === 'number' && req.body.slideIndex >= 0) {
      streamState.slideIndex = Math.floor(req.body.slideIndex);
    }

    broadcastEvent('stream:sync', { ...streamState });
    res.json({ stream: { ...streamState } });
  });

  app.post('/api/stream/start', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.authMember!;
    if (!isActingAdminOrMe(actor)) {
      res.status(403).json({
        error: 'Access denied: Only Me (Host) and Admins can start the live stream.',
      });
      return;
    }

    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
      streamState.title = req.body.title.trim().slice(0, 100);
    }
    if (typeof req.body?.subject === 'string' && req.body.subject.trim()) {
      streamState.subject = req.body.subject.trim().slice(0, 60);
    }
    if (typeof req.body?.track === 'string' && req.body.track.trim()) {
      streamState.track = req.body.track.trim().slice(0, 80);
    }
    const mode = req.body?.stageMode;
    if (mode === 'whiteboard' || mode === 'code' || mode === 'camera') {
      streamState.stageMode = mode;
    }

    streamState.isLive = true;
    streamState.startedAt = Date.now();
    streamState.startedById = actor.id;
    streamState.startedByName = actor.name;
    streamState.startedByLabel = actor.isOwner ? 'Me (Host)' : 'Admin';

    const recipientSummary = computeRecipientSummary();
    const alert: StreamAlert = {
      id: crypto.randomUUID(),
      type: 'stream_started',
      title: 'Live Stream Started',
      message: `${actor.name} (${streamState.startedByLabel}) started "${streamState.title}" in ${streamState.subject}. Broadcast sent to all ${recipientSummary.totalMembers} members including Me & Admins.`,
      senderName: actor.name,
      senderRoleLabel: streamState.startedByLabel,
      createdAt: Date.now(),
      recipientSummary,
    };

    alertsHistory.unshift(alert);
    if (alertsHistory.length > 50) alertsHistory.pop();

    // Broadcast to EVERY connected member (Students, Admins, and Me)
    broadcastEvent('stream:started', { stream: { ...streamState }, alert });

    res.json({ stream: { ...streamState }, alert });
  });

  app.post('/api/stream/stop', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.authMember!;
    if (!isActingAdminOrMe(actor)) {
      res.status(403).json({
        error: 'Access denied: Only Me (Host) and Admins can stop the live stream.',
      });
      return;
    }

    streamState.isLive = false;
    streamState.startedAt = null;
    streamState.cameraActive = false;
    streamState.micActive = false;
    streamState.screenActive = false;
    latestMediaFrame = null;

    const recipientSummary = computeRecipientSummary();
    const alert: StreamAlert = {
      id: crypto.randomUUID(),
      type: 'stream_stopped',
      title: 'Live Stream Ended',
      message: `${actor.name} (${actor.isOwner ? 'Me (Host)' : 'Admin'}) ended the session "${streamState.title}".`,
      senderName: actor.name,
      senderRoleLabel: actor.isOwner ? 'Me (Host)' : 'Admin',
      createdAt: Date.now(),
      recipientSummary,
    };
    alertsHistory.unshift(alert);
    if (alertsHistory.length > 50) alertsHistory.pop();

    broadcastEvent('stream:stopped', { stream: { ...streamState }, alert });
    res.json({ stream: { ...streamState }, alert });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws') {
      return;
    }
    const token = url.searchParams.get('token') || '';
    const session = verifySessionToken(token);
    if (!session || !membersById.has(session.memberId)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, session);
    });
  });

  wss.on('connection', (ws: WebSocket, session: SessionPayload) => {
    wsClients.set(ws, { memberId: session.memberId, sid: session.sid });
    refreshOnlineFlags();

    const member = membersById.get(session.memberId)!;
    ws.send(
      JSON.stringify({
        event: 'init',
        payload: {
          member: toPublicMember(member),
          snapshot: buildSnapshot(),
          latestMediaFrame,
        },
      })
    );
    broadcastEvent('members:sync', buildSnapshot().members);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { event?: string; payload?: Record<string, unknown> };
        const currentMeta = wsClients.get(ws);
        if (!currentMeta) return;
        const actor = membersById.get(currentMeta.memberId);
        if (!actor) return;

        switch (msg.event) {
          case 'chat:send': {
            const text = typeof msg.payload?.text === 'string' ? msg.payload.text.trim() : '';
            if (!text || text.length > 500) return;
            const entry: ChatMessage = {
              id: crypto.randomUUID(),
              senderId: actor.id,
              senderName: actor.name,
              senderRole: actor.activeRole,
              senderIsOwner: actor.isOwner,
              text,
              createdAt: Date.now(),
            };
            chatHistory.push(entry);
            if (chatHistory.length > 150) chatHistory.shift();
            broadcastEvent('chat:created', entry);
            break;
          }
          case 'hand:toggle': {
            actor.handRaised = !actor.handRaised;
            broadcastEvent('members:sync', buildSnapshot().members);
            break;
          }
          case 'board:stroke': {
            if (!isActingAdminOrMe(actor)) return;
            const stroke = msg.payload?.stroke as BoardStroke | undefined;
            if (
              !stroke ||
              typeof stroke.id !== 'string' ||
              typeof stroke.color !== 'string' ||
              typeof stroke.width !== 'number' ||
              !Array.isArray(stroke.points)
            ) {
              return;
            }
            if (!boardStrokes.some((s) => s.id === stroke.id)) {
              boardStrokes.push({
                id: stroke.id,
                color: stroke.color.slice(0, 20),
                width: Math.min(20, Math.max(1, stroke.width)),
                points: stroke.points.slice(0, 600),
              });
              if (boardStrokes.length > 500) boardStrokes.shift();
              broadcastEvent('board:stroke', stroke);
            }
            break;
          }
          case 'board:clear': {
            if (!isActingAdminOrMe(actor)) return;
            boardStrokes = [];
            broadcastEvent('board:cleared', null);
            break;
          }
          case 'code:update': {
            if (!isActingAdminOrMe(actor)) return;
            if (typeof msg.payload?.title === 'string') {
              codeState.title = msg.payload.title.slice(0, 100);
            }
            if (typeof msg.payload?.code === 'string') {
              codeState.code = msg.payload.code.slice(0, 8000);
            }
            if (typeof msg.payload?.output === 'string') {
              codeState.output = msg.payload.output.slice(0, 2000);
            }
            codeState.updatedAt = Date.now();
            broadcastEvent('code:sync', { ...codeState });
            break;
          }
          case 'media:status': {
            if (!isActingAdminOrMe(actor)) return;
            if (typeof msg.payload?.cameraActive === 'boolean') {
              streamState.cameraActive = msg.payload.cameraActive;
            }
            if (typeof msg.payload?.micActive === 'boolean') {
              streamState.micActive = msg.payload.micActive;
            }
            if (typeof msg.payload?.screenActive === 'boolean') {
              streamState.screenActive = msg.payload.screenActive;
            }
            if (!streamState.cameraActive && !streamState.screenActive) {
              latestMediaFrame = null;
              broadcastEvent('media:frame', null);
            }
            broadcastEvent('stream:sync', { ...streamState });
            break;
          }
          case 'media:frame': {
            if (!isActingAdminOrMe(actor)) return;
            const frame = msg.payload?.frame;
            if (
              typeof frame === 'string' &&
              frame.length <= 280_000 &&
              (frame.startsWith('data:image/jpeg;base64,') ||
                frame.startsWith('data:image/webp;base64,'))
            ) {
              latestMediaFrame = frame;
              broadcastEvent('media:frame', frame);
            }
            break;
          }
          case 'poll:create': {
            if (!isActingAdminOrMe(actor)) return;
            const question =
              typeof msg.payload?.question === 'string' ? msg.payload.question.trim() : '';
            const rawOptions = Array.isArray(msg.payload?.options) ? msg.payload.options : [];
            const options = rawOptions
              .filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
              .slice(0, 4)
              .map((text) => ({ id: crypto.randomUUID(), text: text.trim().slice(0, 80), votes: 0 }));
            if (!question || options.length < 2) return;
            pollVotesByMember.clear();
            activePoll = {
              id: crypto.randomUUID(),
              question: question.slice(0, 140),
              options,
              isOpen: true,
              createdBy: actor.name,
              createdAt: Date.now(),
              totalVotes: 0,
              votedMemberIds: [],
            };
            broadcastEvent('poll:sync', activePoll);
            break;
          }
          case 'poll:vote': {
            if (!activePoll || !activePoll.isOpen) return;
            const optionId = typeof msg.payload?.optionId === 'string' ? msg.payload.optionId : '';
            if (pollVotesByMember.has(actor.id)) return;
            const opt = activePoll.options.find((o) => o.id === optionId);
            if (!opt) return;
            pollVotesByMember.set(actor.id, optionId);
            opt.votes += 1;
            activePoll.totalVotes += 1;
            activePoll.votedMemberIds.push(actor.id);
            broadcastEvent('poll:sync', activePoll);
            break;
          }
          case 'poll:close': {
            if (!isActingAdminOrMe(actor) || !activePoll) return;
            activePoll.isOpen = false;
            broadcastEvent('poll:sync', activePoll);
            break;
          }
          default:
            break;
        }
      } catch {
        // Ignore malformed client messages
      }
    });

    ws.on('close', () => {
      wsClients.delete(ws);
      refreshOnlineFlags();
      broadcastEvent('members:sync', buildSnapshot().members);
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`sphs online classes® server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start sphs online classes® server:', err);
  process.exit(1);
});
