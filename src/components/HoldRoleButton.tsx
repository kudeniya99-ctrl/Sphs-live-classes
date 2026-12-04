import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck, GraduationCap } from 'lucide-react';
import type { UserRole } from '../types.ts';

interface HoldRoleButtonProps {
  currentRole: UserRole;
  onSwitchComplete: () => void;
  enableKey8Hold?: boolean;
  disabled?: boolean;
  compact?: boolean;
  labelOverride?: string;
}

const HOLD_DURATION_MS = 1000;

export function HoldRoleButton({
  currentRole,
  onSwitchComplete,
  enableKey8Hold = false,
  disabled = false,
  compact = false,
  labelOverride,
}: HoldRoleButtonProps) {
  const [progress, setProgress] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number | null>(null);
  const key8HeldRef = useRef(false);
  const completedRef = useRef(false);

  const stopHold = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    startTimeRef.current = null;
    completedRef.current = false;
    setIsHolding(false);
    setProgress(0);
  }, []);

  const startHold = useCallback(() => {
    if (disabled || startTimeRef.current !== null) return;
    completedRef.current = false;
    startTimeRef.current = performance.now();
    setIsHolding(true);

    const tick = (now: number) => {
      if (startTimeRef.current === null) return;
      const elapsed = now - startTimeRef.current;
      const pct = Math.min(1, elapsed / HOLD_DURATION_MS);
      setProgress(pct);

      if (pct >= 1 && !completedRef.current) {
        completedRef.current = true;
        stopHold();
        onSwitchComplete();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [disabled, onSwitchComplete, stopHold]);

  useEffect(() => {
    if (!enableKey8Hold || disabled) return;

    const isEditableElement = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '8' || e.repeat || isEditableElement(e.target)) return;
      if (!key8HeldRef.current) {
        key8HeldRef.current = true;
        startHold();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key !== '8') return;
      if (key8HeldRef.current) {
        key8HeldRef.current = false;
        stopHold();
      }
    };

    const handleBlur = () => {
      if (key8HeldRef.current) {
        key8HeldRef.current = false;
        stopHold();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
      stopHold();
    };
  }, [enableKey8Hold, disabled, startHold, stopHold]);

  const targetLabel = currentRole === 'admin' ? 'Student' : 'Admin';
  const defaultLabel = compact
    ? `Hold to ${targetLabel}`
    : enableKey8Hold
      ? `Hold 8 or Press to Switch to ${targetLabel}`
      : `Hold to Switch to ${targetLabel}`;

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={startHold}
      onPointerUp={stopHold}
      onPointerLeave={stopHold}
      onPointerCancel={stopHold}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          stopHold();
        }
      }}
      aria-label={labelOverride || defaultLabel}
      className={`relative overflow-hidden select-none inline-flex items-center justify-center gap-2 border font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 whitespace-nowrap shrink-0 ${
        compact ? 'min-h-[36px] px-3 py-1.5 text-xs rounded-lg' : 'min-h-[42px] px-4 py-2 text-xs rounded-lg'
      } ${
        disabled
          ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
          : isHolding
            ? 'border-amber-500 bg-amber-50 text-amber-950 cursor-grabbing'
            : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50 hover:border-slate-400 cursor-pointer'
      }`}
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 bg-amber-400/35 origin-left pointer-events-none"
        style={{ transform: `scaleX(${progress})` }}
      />
      <span className="relative z-10 flex items-center gap-1.5">
        {currentRole === 'admin' ? (
          <GraduationCap className="w-3.5 h-3.5 text-slate-600 shrink-0" />
        ) : (
          <ShieldCheck className="w-3.5 h-3.5 text-blue-600 shrink-0" />
        )}
        <span>{isHolding ? `Holding… switching to ${targetLabel}` : labelOverride || defaultLabel}</span>
        {enableKey8Hold && !compact && (
          <kbd className="ml-1 px-1.5 py-0.5 text-[11px] font-mono bg-slate-100 border border-slate-300 rounded text-slate-700">
            8
          </kbd>
        )}
      </span>
    </button>
  );
}
