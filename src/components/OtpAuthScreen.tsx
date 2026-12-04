import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Lock,
  MessageSquareText,
  Phone,
  ShieldCheck,
  User,
  GraduationCap,
  Radio,
} from 'lucide-react';
import type { ClassroomSnapshot, MemberPublic, UserRole } from '../types.ts';
import { HoldRoleButton } from './HoldRoleButton.tsx';

interface AuthStatus {
  adminKeyConfigured: boolean;
  envAdminKeyLocked: boolean;
  ownerClaimed: boolean;
  smsConfigured: boolean;
  streamIsLive: boolean;
  memberCount: number;
}

interface OtpAuthScreenProps {
  onAuthenticated: (payload: {
    token: string;
    member: MemberPublic;
    snapshot: ClassroomSnapshot;
  }) => void;
}

export function OtpAuthScreen({ onAuthenticated }: OtpAuthScreenProps) {
  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    adminKeyConfigured: false,
    envAdminKeyLocked: false,
    ownerClaimed: false,
    smsConfigured: false,
    streamIsLive: false,
    memberCount: 0,
  });

  const [requestedRole, setRequestedRole] = useState<UserRole>('admin');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [otp, setOtp] = useState('');
  const [step, setStep] = useState<'identity' | 'verify'>('identity');

  const [previewOtp, setPreviewOtp] = useState<string | null>(null);
  const [maskedPhone, setMaskedPhone] = useState('');
  const [deliveryMode, setDeliveryMode] = useState<'sms' | 'preview'>('preview');
  const [countdown, setCountdown] = useState(0);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const fetchStatus = async () => {
    try {
      const res = await fetch('/api/auth/status');
      if (res.ok) {
        const data = (await res.json()) as AuthStatus;
        setAuthStatus(data);
      }
    } catch {
      // Ignore transient status fetch failure
    }
  };

  useEffect(() => {
    void fetchStatus();
  }, []);

  useEffect(() => {
    if (countdown <= 0) return;
    const id = window.setInterval(() => {
      setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [countdown]);

  const handleSendOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, phone, requestedRole }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Unable to send OTP.');
        return;
      }
      setDeliveryMode(data.deliveryMode);
      setPreviewOtp(data.previewOtp || null);
      setMaskedPhone(data.maskedPhone || phone);
      setCountdown(data.expiresInSeconds || 300);
      setStep('verify');
    } catch {
      setError('Network error while sending OTP. Please retry.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          phone,
          otp,
          requestedRole,
          adminPasscode: requestedRole === 'admin' ? adminPasscode : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'OTP verification failed.');
        return;
      }
      onAuthenticated({
        token: data.token,
        member: data.member,
        snapshot: data.snapshot,
      });
    } catch {
      setError('Network error while verifying OTP.');
    } finally {
      setLoading(false);
    }
  };

  const toggleLoginRole = () => {
    setError(null);
    setRequestedRole((prev) => (prev === 'admin' ? 'student' : 'admin'));
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <span className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            sphs online classes®
          </span>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#features" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Live Studio
            </a>
            <a href="#verify-panel" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              OTP Sign In
            </a>
            <a href="#roles-info" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Role Controls
            </a>
          </nav>
          <div className="flex items-center shrink-0">
            <a
              href="#verify-panel"
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
            >
              Verify Identity
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-10 lg:py-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Studio Showcase */}
          <section id="features" className="lg:col-span-7 flex flex-col justify-between gap-8">
            <div className="space-y-4">
              <p className="text-xs font-medium text-slate-500">
                Interactive STEM Classroom · OTP Verified Access · Real-Time Broadcast
              </p>
              <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 text-balance max-w-2xl">
                Live Coding &amp; Study Streams Built for Verified Classrooms
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
                Teach with an interactive whiteboard, live code lab, and camera stage. Both Admins and Students sign in securely with Name, Phone Number, and server-verified OTP. Only Me (Host) and Admins can start the stream—instantly alerting every member.
              </p>
            </div>

            <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-900 aspect-video w-full">
              {!imgFailed ? (
                <img
                  src="/src/assets/images/stream_standby_banner_1796395901095.jpg"
                  alt="Online study studio desk with math graphing tablet and microphone"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-slate-300 p-8 text-center">
                  <Radio className="w-10 h-10 text-blue-400 mb-3" />
                  <p className="font-display text-lg font-semibold text-white">
                    sphs online classes® Classroom Stage
                  </p>
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/25 to-transparent flex flex-col justify-end p-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium text-slate-300">
                      {authStatus.streamIsLive
                        ? 'Classroom Session Active · Join via OTP'
                        : 'Ready for Host or Admin Broadcast'}
                    </p>
                    <p className="font-display text-lg font-semibold text-white mt-0.5">
                      CuriousJr-Style Interactive Whiteboard &amp; Code Lab
                    </p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-200 bg-slate-900/80 border border-slate-700 px-3 py-1.5 rounded-md">
                    {authStatus.memberCount} Verified Members
                  </span>
                </div>
              </div>
            </div>

            <div id="roles-info" className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-2 border-t border-slate-200">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  01. Dual OTP Verification
                </h2>
                <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                  Students and Admins verify phone ownership with a 6-digit HMAC-secured OTP before entering.
                </p>
              </div>
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  02. Hold 8 Role Switch
                </h2>
                <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                  Hold the <kbd className="font-mono text-xs px-1 py-0.5 bg-slate-200 rounded">8</kbd> key or Hold button to switch between Admin and Student modes cleanly.
                </p>
              </div>
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  03. Me &amp; Admin Broadcasts
                </h2>
                <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                  Only Me and Admins can start streams, immediately notifying every connected member.
                </p>
              </div>
            </div>
          </section>

          {/* Right OTP Verification Card */}
          <section
            id="verify-panel"
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between"
          >
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl font-bold text-slate-900">
                    Sign In with OTP
                  </h2>
                  <p className="text-sm text-slate-600 mt-1">
                    Verify your name and phone number to join the classroom.
                  </p>
                </div>
              </div>

              {/* Role Segmented Tabs + Hold 8 Switch */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600">Select Account Type</span>
                  <HoldRoleButton
                    currentRole={requestedRole}
                    onSwitchComplete={toggleLoginRole}
                    enableKey8Hold={true}
                    compact={true}
                    labelOverride={`Hold 8 → ${requestedRole === 'admin' ? 'Student' : 'Admin'}`}
                  />
                </div>

                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setRequestedRole('student');
                      setError(null);
                    }}
                    className={`flex items-center justify-center gap-2 py-2.5 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                      requestedRole === 'student'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <GraduationCap className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>Student</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRequestedRole('admin');
                      setError(null);
                    }}
                    className={`flex items-center justify-center gap-2 py-2.5 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                      requestedRole === 'admin'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>{!authStatus.ownerClaimed ? 'Admin / Me (Host)' : 'Admin'}</span>
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="p-3.5 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800"
                >
                  {error}
                </div>
              )}

              {step === 'identity' ? (
                <form onSubmit={handleSendOtp} className="space-y-4">
                  <div>
                    <label htmlFor="auth-name" className="block text-sm font-medium text-slate-800 mb-1.5">
                      Full Name
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-name"
                        type="text"
                        required
                        minLength={2}
                        maxLength={60}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={requestedRole === 'admin' ? 'e.g. Aarav Sharma (Teacher)' : 'e.g. Riya Patel'}
                        className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="auth-phone" className="block text-sm font-medium text-slate-800 mb-1.5">
                      Phone Number
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-phone"
                        type="tel"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+91 98765 43210"
                        className="w-full pl-10 pr-4 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      Enter 10 to 15 digits. We send a 6-digit verification code.
                    </p>
                  </div>

                  {requestedRole === 'admin' && (
                    <div>
                      <label htmlFor="auth-admin-key" className="block text-sm font-medium text-slate-800 mb-1.5">
                        {authStatus.adminKeyConfigured
                          ? 'Classroom Admin Key'
                          : 'Create Classroom Admin Key (First-Run Host Setup)'}
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          id="auth-admin-key"
                          type="password"
                          required
                          minLength={4}
                          value={adminPasscode}
                          onChange={(e) => setAdminPasscode(e.target.value)}
                          placeholder={
                            authStatus.adminKeyConfigured
                              ? 'Enter your Classroom Admin Key'
                              : 'Choose a key (min 4 characters)'
                          }
                          className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                        />
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {authStatus.adminKeyConfigured
                          ? 'Protects stream-start and member-management privileges.'
                          : 'First Admin sign-in claims the Me (Primary Host) seat and locks Admin access.'}
                      </p>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[44px] px-4 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {loading ? 'Sending OTP…' : 'Send Verification OTP'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
                    <div className="text-xs text-slate-700">
                      <p className="font-semibold text-slate-900">
                        {name} · {requestedRole === 'admin' ? 'Admin' : 'Student'}
                      </p>
                      <p className="font-mono tabular-nums text-slate-500 mt-0.5">
                        Code sent to {maskedPhone}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setStep('identity');
                        setOtp('');
                        setError(null);
                      }}
                      className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Edit Details
                    </button>
                  </div>

                  {deliveryMode === 'preview' && previewOtp && (
                    <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/70 flex items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <MessageSquareText className="w-4 h-4 text-blue-700 mt-0.5 shrink-0" />
                        <div className="text-xs text-blue-950">
                          <p className="font-semibold">Preview SMS Inbox</p>
                          <p className="mt-0.5">
                            Your verification OTP is{' '}
                            <span className="font-mono font-bold tabular-nums tracking-wider">
                              {previewOtp}
                            </span>
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setOtp(previewOtp)}
                        className="px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-blue-200 rounded-md hover:bg-blue-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Fill Code
                      </button>
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="auth-otp" className="text-sm font-medium text-slate-800">
                        Enter 6-Digit OTP
                      </label>
                      <span className="text-xs font-mono tabular-nums text-slate-500">
                        {countdown > 0 ? `Expires ${formatTimer(countdown)}` : 'Expired'}
                      </span>
                    </div>
                    <input
                      id="auth-otp"
                      type="text"
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      required
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="••••••"
                      className="w-full px-4 py-3 text-center text-xl font-mono font-semibold tracking-[0.4em] tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                  </div>

                  {requestedRole === 'admin' && !adminPasscode && (
                    <div>
                      <label htmlFor="verify-admin-key" className="block text-sm font-medium text-slate-800 mb-1.5">
                        Classroom Admin Key
                      </label>
                      <input
                        id="verify-admin-key"
                        type="password"
                        required
                        minLength={4}
                        value={adminPasscode}
                        onChange={(e) => setAdminPasscode(e.target.value)}
                        placeholder="Enter Classroom Admin Key"
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  )}

                  <div className="flex flex-col gap-2.5">
                    <button
                      type="submit"
                      disabled={loading || otp.length !== 6}
                      className="w-full min-h-[44px] px-4 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{loading ? 'Verifying…' : 'Verify OTP & Enter Classroom'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void handleSendOtp()}
                      className="w-full py-2 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                    >
                      Resend OTP Code
                    </button>
                  </div>
                </form>
              )}
            </div>

            <div className="pt-5 mt-6 border-t border-slate-200 flex items-center gap-2 text-xs text-slate-500">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                OTPs are cryptographically hashed on the server and expire in 5 minutes.
              </span>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
