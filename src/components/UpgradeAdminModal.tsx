import { useState } from 'react';
import { KeyRound, ShieldCheck, X } from 'lucide-react';
import type { MemberPublic } from '../types.ts';

interface UpgradeAdminModalProps {
  member: MemberPublic;
  token: string;
  onClose: () => void;
  onUpgraded: (updated: MemberPublic) => void;
}

export function UpgradeAdminModal({
  member,
  token,
  onClose,
  onUpgraded,
}: UpgradeAdminModalProps) {
  const [adminPasscode, setAdminPasscode] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [previewOtp, setPreviewOtp] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendVerificationOtp = async () => {
    setError(null);
    setLoading(true);
    try {
      // Request OTP for the member's phone number? We can ask for phone confirmation or trigger via dedicated endpoint.
      // Let's ask the user to confirm their phone number so it matches their verified identity.
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: member.name,
          phone: phoneConfirm,
          requestedRole: 'admin',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not send OTP.');
        return;
      }
      setPreviewOtp(data.previewOtp || null);
      setOtpSent(true);
    } catch {
      setError('Network error sending OTP.');
    } finally {
      setLoading(false);
    }
  };

  const [phoneConfirm, setPhoneConfirm] = useState('');

  const handleUpgrade = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/roles/upgrade-to-admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ otp, adminPasscode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Admin verification failed.');
        return;
      }
      onUpgraded(data.member);
      onClose();
    } catch {
      setError('Network error verifying admin upgrade.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="upgrade-modal-title"
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-blue-600 shrink-0" />
            <div>
              <h2 id="upgrade-modal-title" className="font-display text-lg font-bold text-slate-900">
                Verify Identity for Admin Role
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Confirm your phone OTP and Classroom Admin Key to switch from Student to Admin.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800">
            {error}
          </div>
        )}

        <form onSubmit={handleUpgrade} className="space-y-4">
          <div>
            <label htmlFor="upgrade-phone" className="block text-xs font-medium text-slate-700 mb-1">
              Confirm Phone Number ({member.maskedPhone})
            </label>
            <div className="flex gap-2">
              <input
                id="upgrade-phone"
                type="tel"
                required
                value={phoneConfirm}
                onChange={(e) => setPhoneConfirm(e.target.value)}
                placeholder="Enter your registered phone"
                className="flex-1 px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="button"
                disabled={loading || !phoneConfirm.trim()}
                onClick={() => void sendVerificationOtp()}
                className="px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {otpSent ? 'Resend' : 'Send OTP'}
              </button>
            </div>
          </div>

          {previewOtp && (
            <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-950 flex items-center justify-between">
              <span>
                Preview SMS OTP: <strong className="font-mono">{previewOtp}</strong>
              </span>
              <button
                type="button"
                onClick={() => setOtp(previewOtp)}
                className="text-xs font-semibold text-blue-700 underline cursor-pointer"
              >
                Fill
              </button>
            </div>
          )}

          <div>
            <label htmlFor="upgrade-otp" className="block text-xs font-medium text-slate-700 mb-1">
              6-Digit OTP
            </label>
            <input
              id="upgrade-otp"
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="••••••"
              className="w-full px-3 py-2 text-sm font-mono tracking-widest bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="upgrade-key" className="block text-xs font-medium text-slate-700 mb-1">
              Classroom Admin Key
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="upgrade-key"
                type="password"
                required
                minLength={4}
                value={adminPasscode}
                onChange={(e) => setAdminPasscode(e.target.value)}
                placeholder="Enter Classroom Admin Key"
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || otp.length !== 6 || !adminPasscode}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Verifying…' : 'Verify & Switch to Admin'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
