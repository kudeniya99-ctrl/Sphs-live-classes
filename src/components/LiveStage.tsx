import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Camera,
  CameraOff,
  Code2,
  Eraser,
  Lock,
  Mic,
  MicOff,
  MonitorUp,
  PenTool,
  Play,
  Plus,
  Radio,
  Square,
  Video,
} from 'lucide-react';
import type {
  BoardStroke,
  LiveCodeState,
  LivePoll,
  MemberPublic,
  StageMode,
  StreamState,
} from '../types.ts';

interface LiveStageProps {
  member: MemberPublic;
  stream: StreamState;
  strokes: BoardStroke[];
  codeState: LiveCodeState;
  poll: LivePoll | null;
  remoteMediaFrame: string | null;
  streamActionLoading: boolean;
  onUpdateConfig: (patch: Partial<StreamState>) => void;
  onStartStream: (config: { title: string; subject: string; track: string; stageMode: StageMode }) => void;
  onStopStream: () => void;
  onSendStroke: (stroke: BoardStroke) => void;
  onClearBoard: () => void;
  onUpdateCode: (next: { title: string; code: string; output: string }) => void;
  onMediaStatus: (status: { cameraActive?: boolean; micActive?: boolean; screenActive?: boolean }) => void;
  onSendMediaFrame: (frame: string | null) => void;
  onCreatePoll: (question: string, options: string[]) => void;
  onVotePoll: (optionId: string) => void;
  onClosePoll: () => void;
}

const PEN_COLORS = ['#38BDF8', '#FBBF24', '#34D399', '#F87171', '#FFFFFF'];

function runCodeInSandboxWorker(code: string): Promise<string> {
  return new Promise((resolve) => {
    const workerSource = `
      self.onmessage = function(e) {
        const logs = [];
        const safeConsole = {
          log: function() {
            const parts = Array.prototype.slice.call(arguments).map(function(a) {
              try { return typeof a === 'object' ? JSON.stringify(a) : String(a); }
              catch (_) { return String(a); }
            });
            logs.push(parts.join(' '));
          }
        };
        try {
          const fn = new Function('console', e.data);
          fn(safeConsole);
          self.postMessage({ ok: true, output: logs.join('\\n') || '(No console output)' });
        } catch (err) {
          self.postMessage({ ok: false, output: 'Error: ' + (err && err.message ? err.message : String(err)) });
        }
      };
    `;
    const blob = new Blob([workerSource], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    const timer = window.setTimeout(() => {
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve('Execution timed out after 500ms');
    }, 500);

    worker.onmessage = (evt) => {
      window.clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(evt.data?.output || '(No output)');
    };
    worker.onerror = (err) => {
      window.clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(`Error: ${err.message}`);
    };
    worker.postMessage(code);
  });
}

export function LiveStage({
  member,
  stream,
  strokes,
  codeState,
  poll,
  remoteMediaFrame,
  streamActionLoading,
  onUpdateConfig,
  onStartStream,
  onStopStream,
  onSendStroke,
  onClearBoard,
  onUpdateCode,
  onMediaStatus,
  onSendMediaFrame,
  onCreatePoll,
  onVotePoll,
  onClosePoll,
}: LiveStageProps) {
  const canControlStream = member.activeRole === 'admin';

  // Local setup form state synced with server stream config
  const [setupTitle, setSetupTitle] = useState(stream.title);
  const [setupSubject, setSetupSubject] = useState(stream.subject);
  const [setupTrack, setSetupTrack] = useState(stream.track);
  const [showSetupDrawer, setShowSetupDrawer] = useState(false);

  // Elapsed timer when live
  const [elapsedSec, setElapsedSec] = useState(0);

  // Whiteboard state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const currentPointsRef = useRef<Array<{ x: number; y: number }>>([]);
  const [penColor, setPenColor] = useState('#38BDF8');
  const [penWidth, setPenWidth] = useState(3);
  const [showBlueprint, setShowBlueprint] = useState(false);

  // Code Lab local draft
  const [localCodeTitle, setLocalCodeTitle] = useState(codeState.title);
  const [localCode, setLocalCode] = useState(codeState.code);
  const [localOutput, setLocalOutput] = useState(codeState.output);

  // Camera / Screen capture
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [localCamOn, setLocalCamOn] = useState(false);
  const [localMicOn, setLocalMicOn] = useState(false);
  const [localScreenOn, setLocalScreenOn] = useState(false);

  // Quick Poll builder
  const [showPollForm, setShowPollForm] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('What is the time complexity of Binary Search?');
  const [pollOpt1, setPollOpt1] = useState('O(log n)');
  const [pollOpt2, setPollOpt2] = useState('O(n)');
  const [pollOpt3, setPollOpt3] = useState('O(n²)');

  // Image fallbacks
  const [standbyImgFailed, setStandbyImgFailed] = useState(false);
  const [blueprintImgFailed, setBlueprintImgFailed] = useState(false);

  useEffect(() => {
    setSetupTitle(stream.title);
    setSetupSubject(stream.subject);
    setSetupTrack(stream.track);
  }, [stream.title, stream.subject, stream.track]);

  useEffect(() => {
    setLocalCodeTitle(codeState.title);
    setLocalCode(codeState.code);
    setLocalOutput(codeState.output);
  }, [codeState.title, codeState.code, codeState.output, codeState.updatedAt]);

  useEffect(() => {
    if (!stream.isLive || !stream.startedAt) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - stream.startedAt!) / 1000)));
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [stream.isLive, stream.startedAt]);

  // Redraw whiteboard strokes
  const redrawBoard = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    if (canvas.width !== Math.floor(rect.width) || canvas.height !== Math.floor(rect.height)) {
      canvas.width = Math.floor(rect.width);
      canvas.height = Math.floor(rect.height);
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (const stroke of strokes) {
      if (stroke.points.length === 0) continue;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      const first = stroke.points[0]!;
      ctx.moveTo(first.x * canvas.width, first.y * canvas.height);
      for (let i = 1; i < stroke.points.length; i++) {
        const pt = stroke.points[i]!;
        ctx.lineTo(pt.x * canvas.width, pt.y * canvas.height);
      }
      ctx.stroke();
    }
  }, [strokes]);

  useEffect(() => {
    redrawBoard();
    const onResize = () => redrawBoard();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [redrawBoard, stream.stageMode, stream.isLive]);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handleBoardPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canControlStream || !stream.isLive) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getNormalizedPoint(e);
    currentPointsRef.current = [pt];
  };

  const handleBoardPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !canControlStream || !stream.isLive) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const pt = getNormalizedPoint(e);
    const pts = currentPointsRef.current;
    const prev = pts[pts.length - 1];
    pts.push(pt);

    if (canvas && ctx && prev) {
      ctx.strokeStyle = penColor;
      ctx.lineWidth = penWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(prev.x * canvas.width, prev.y * canvas.height);
      ctx.lineTo(pt.x * canvas.width, pt.y * canvas.height);
      ctx.stroke();
    }
  };

  const handleBoardPointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const pts = currentPointsRef.current;
    currentPointsRef.current = [];
    if (pts.length > 0) {
      onSendStroke({
        id: crypto.randomUUID(),
        color: penColor,
        width: penWidth,
        points: pts,
      });
    }
  };

  // Stop local media tracks on unmount or stream stop
  const stopAllMedia = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setLocalCamOn(false);
    setLocalMicOn(false);
    setLocalScreenOn(false);
    onMediaStatus({ cameraActive: false, micActive: false, screenActive: false });
    onSendMediaFrame(null);
  }, [onMediaStatus, onSendMediaFrame]);

  useEffect(() => {
    if (!stream.isLive && (localCamOn || localScreenOn || localMicOn)) {
      stopAllMedia();
    }
  }, [stream.isLive, localCamOn, localScreenOn, localMicOn, stopAllMedia]);

  useEffect(() => {
    return () => {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  // Periodic frame relay when presenter camera/screen is active
  useEffect(() => {
    if (!canControlStream || !stream.isLive || (!localCamOn && !localScreenOn)) {
      return;
    }
    const id = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;
      if (!captureCanvasRef.current) {
        captureCanvasRef.current = document.createElement('canvas');
      }
      const c = captureCanvasRef.current;
      const targetW = 640;
      const targetH = Math.round((video.videoHeight / video.videoWidth) * targetW) || 360;
      c.width = targetW;
      c.height = targetH;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, targetW, targetH);
      const dataUrl = c.toDataURL('image/jpeg', 0.55);
      if (dataUrl.length <= 270_000) {
        onSendMediaFrame(dataUrl);
      }
    }, 350);

    return () => window.clearInterval(id);
  }, [canControlStream, stream.isLive, localCamOn, localScreenOn, onSendMediaFrame]);

  const toggleCamera = async () => {
    if (!canControlStream) return;
    setMediaError(null);
    if (localCamOn) {
      stopAllMedia();
      return;
    }
    try {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      const ms = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      mediaStreamRef.current = ms;
      if (videoRef.current) {
        videoRef.current.srcObject = ms;
      }
      setLocalCamOn(true);
      setLocalMicOn(true);
      setLocalScreenOn(false);
      onMediaStatus({ cameraActive: true, micActive: true, screenActive: false });
      onUpdateConfig({ stageMode: 'camera' });
    } catch {
      setMediaError('Camera or microphone permission unavailable. You can still teach using Whiteboard or Code Lab.');
    }
  };

  const toggleScreenShare = async () => {
    if (!canControlStream) return;
    setMediaError(null);
    if (localScreenOn) {
      stopAllMedia();
      return;
    }
    try {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      const ms = await navigator.mediaDevices.getDisplayMedia({ video: true });
      mediaStreamRef.current = ms;
      if (videoRef.current) {
        videoRef.current.srcObject = ms;
      }
      ms.getVideoTracks()[0]?.addEventListener('ended', () => {
        stopAllMedia();
      });
      setLocalScreenOn(true);
      setLocalCamOn(false);
      onMediaStatus({ cameraActive: false, screenActive: true });
      onUpdateConfig({ stageMode: 'camera' });
    } catch {
      setMediaError('Screen share was cancelled or blocked by browser permissions.');
    }
  };

  const toggleMic = () => {
    if (!mediaStreamRef.current) return;
    const audioTracks = mediaStreamRef.current.getAudioTracks();
    const next = !localMicOn;
    audioTracks.forEach((t) => {
      t.enabled = next;
    });
    setLocalMicOn(next);
    onMediaStatus({ micActive: next });
  };

  const handleRunCode = async () => {
    const out = await runCodeInSandboxWorker(localCode);
    setLocalOutput(out);
    onUpdateCode({ title: localCodeTitle, code: localCode, output: out });
  };

  const formatElapsed = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) {
      return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const hasVoted = Boolean(poll && poll.votedMemberIds.includes(member.id));

  return (
    <div className="space-y-4">
      {/* Stream Header & Host Control Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              {stream.isLive ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                  <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" aria-hidden="true" />
                  LIVE
                </span>
              ) : (
                <span className="font-medium text-slate-600">STANDBY</span>
              )}
              <span aria-hidden="true">·</span>
              <span>{stream.subject}</span>
              <span aria-hidden="true">·</span>
              <span>{stream.track}</span>
              {stream.isLive && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-700">
                    {formatElapsed(elapsedSec)}
                  </span>
                </>
              )}
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 mt-1 truncate">
              {stream.title}
            </h1>
            {stream.isLive && stream.startedByName && (
              <p className="text-xs text-slate-600 mt-0.5">
                Streaming with {stream.startedByName} ({stream.startedByLabel})
              </p>
            )}
          </div>

          {/* Stream Start/Stop Controls — ONLY Me and Admin */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {canControlStream ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowSetupDrawer((prev) => !prev)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {showSetupDrawer ? 'Close Setup' : 'Stream Setup'}
                </button>
                {!stream.isLive ? (
                  <button
                    type="button"
                    disabled={streamActionLoading}
                    onClick={() =>
                      onStartStream({
                        title: setupTitle,
                        subject: setupSubject,
                        track: setupTrack,
                        stageMode: stream.stageMode,
                      })
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Radio className="w-4 h-4 shrink-0" />
                    <span>{streamActionLoading ? 'Starting…' : 'Start Stream'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={streamActionLoading}
                    onClick={onStopStream}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 shrink-0" />
                    <span>{streamActionLoading ? 'Ending…' : 'End Stream'}</span>
                  </button>
                )}
              </>
            ) : (
              <div className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 border border-slate-200 rounded-lg">
                <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Only Me (Host) &amp; Admins can start streams</span>
              </div>
            )}
          </div>
        </div>

        {/* Stream Setup Editor (Admin / Me only) */}
        {canControlStream && showSetupDrawer && (
          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="stream-title" className="block text-xs font-medium text-slate-700 mb-1">
                Lesson Title
              </label>
              <input
                id="stream-title"
                type="text"
                value={setupTitle}
                onChange={(e) => setSetupTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label htmlFor="stream-subject" className="block text-xs font-medium text-slate-700 mb-1">
                Subject
              </label>
              <input
                id="stream-subject"
                type="text"
                value={setupSubject}
                onChange={(e) => setSetupSubject(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label htmlFor="stream-track" className="block text-xs font-medium text-slate-700 mb-1">
                  Track / Grade
                </label>
                <input
                  id="stream-track"
                  type="text"
                  value={setupTrack}
                  onChange={(e) => setSetupTrack(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  onUpdateConfig({ title: setupTitle, subject: setupSubject, track: setupTrack });
                  setShowSetupDrawer(false);
                }}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>
        )}

        {/* Stage Mode & Presenter Controls */}
        {canControlStream && (
          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => onUpdateConfig({ stageMode: 'whiteboard' })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  stream.stageMode === 'whiteboard'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <PenTool className="w-3.5 h-3.5 shrink-0" />
                <span>Whiteboard</span>
              </button>
              <button
                type="button"
                onClick={() => onUpdateConfig({ stageMode: 'code' })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  stream.stageMode === 'code'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Code2 className="w-3.5 h-3.5 shrink-0" />
                <span>Code Lab</span>
              </button>
              <button
                type="button"
                onClick={() => onUpdateConfig({ stageMode: 'camera' })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  stream.stageMode === 'camera'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Video className="w-3.5 h-3.5 shrink-0" />
                <span>Camera / Screen</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!stream.isLive}
                onClick={() => void toggleCamera()}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  localCamOn
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {localCamOn ? <CameraOff className="w-3.5 h-3.5" /> : <Camera className="w-3.5 h-3.5" />}
                <span>{localCamOn ? 'Stop Camera' : 'Camera'}</span>
              </button>

              <button
                type="button"
                disabled={!stream.isLive || (!localCamOn && !localScreenOn)}
                onClick={toggleMic}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  localMicOn
                    ? 'border-blue-300 bg-blue-50 text-blue-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {localMicOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                <span>{localMicOn ? 'Mic On' : 'Mic Off'}</span>
              </button>

              <button
                type="button"
                disabled={!stream.isLive}
                onClick={() => void toggleScreenShare()}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  localScreenOn
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <MonitorUp className="w-3.5 h-3.5" />
                <span>{localScreenOn ? 'Stop Share' : 'Share Screen'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowPollForm((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>Quick Quiz</span>
              </button>
            </div>
          </div>
        )}

        {mediaError && (
          <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900">
            {mediaError}
          </div>
        )}
      </div>

      {/* Main Cinema / Teaching Stage */}
      <div className="relative bg-slate-900 border border-slate-800 rounded-xl overflow-hidden aspect-video w-full">
        {!stream.isLive ? (
          <>
            {!standbyImgFailed ? (
              <img
                src="/src/assets/images/stream_standby_banner_1796395901095.jpg"
                alt="Study stream standby studio desk"
                referrerPolicy="no-referrer"
                onError={() => setStandbyImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full bg-slate-900" />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/55 to-slate-950/25 flex flex-col justify-end p-6 sm:p-8">
              <div className="max-w-xl space-y-3">
                <p className="text-xs font-medium text-slate-300">
                  Stream Offline · {stream.subject}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white text-balance">
                  {canControlStream
                    ? 'Ready to Start the Live Study Stream'
                    : 'Waiting for Host (Me) or Admin to Go Live'}
                </h2>
                <p className="text-sm text-slate-200 leading-relaxed">
                  {canControlStream
                    ? 'Clicking Start Stream immediately broadcasts a notification message to all verified members, including Admins and Me, and opens the interactive stage.'
                    : 'As soon as Me (Host) or an Admin starts the class stream, you will receive an instant alert message and the lesson will appear here.'}
                </p>
                {canControlStream && (
                  <div className="pt-1">
                    <button
                      type="button"
                      disabled={streamActionLoading}
                      onClick={() =>
                        onStartStream({
                          title: setupTitle,
                          subject: setupSubject,
                          track: setupTrack,
                          stageMode: stream.stageMode,
                        })
                      }
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors cursor-pointer"
                    >
                      <Radio className="w-4 h-4" />
                      <span>{streamActionLoading ? 'Starting Stream…' : 'Start Stream & Alert All Members'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </>
        ) : stream.stageMode === 'whiteboard' ? (
          <div className="relative w-full h-full bg-slate-950 flex flex-col">
            {showBlueprint && !blueprintImgFailed && (
              <img
                src="/src/assets/images/lesson_science_visual_1796395901949.jpg"
                alt="STEM Sine Functions and Geometry Blueprint"
                referrerPolicy="no-referrer"
                onError={() => setBlueprintImgFailed(true)}
                className="absolute inset-0 w-full h-full object-cover opacity-80 pointer-events-none"
              />
            )}
            {/* Subtle coordinate grid */}
            <div
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none opacity-20"
              style={{
                backgroundImage:
                  'linear-gradient(to right, #334155 1px, transparent 1px), linear-gradient(to bottom, #334155 1px, transparent 1px)',
                backgroundSize: '36px 36px',
              }}
            />

            <canvas
              ref={canvasRef}
              onPointerDown={handleBoardPointerDown}
              onPointerMove={handleBoardPointerMove}
              onPointerUp={handleBoardPointerUp}
              onPointerCancel={handleBoardPointerUp}
              className={`relative z-10 w-full h-full touch-none ${
                canControlStream ? 'cursor-crosshair' : 'cursor-default'
              }`}
            />

            {/* Whiteboard Controls Overlay */}
            <div className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
              <span className="pointer-events-auto px-2.5 py-1 text-xs font-medium text-slate-200 bg-slate-900/85 border border-slate-700 rounded-md">
                Interactive Teaching Board {canControlStream ? '· Draw with mouse or touch' : '· View only'}
              </span>

              {canControlStream && (
                <div className="pointer-events-auto flex items-center gap-2 bg-slate-900/90 border border-slate-700 rounded-lg px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => setShowBlueprint((p) => !p)}
                    className={`px-2 py-1 text-xs font-medium rounded ${
                      showBlueprint ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                    } cursor-pointer`}
                  >
                    STEM Slide
                  </button>
                  <div className="flex items-center gap-1.5 border-l border-slate-700 pl-2">
                    {PEN_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Select color ${c}`}
                        onClick={() => setPenColor(c)}
                        className={`w-4 h-4 rounded-full border cursor-pointer ${
                          penColor === c ? 'border-white scale-110' : 'border-slate-600'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                  <select
                    aria-label="Stroke width"
                    value={penWidth}
                    onChange={(e) => setPenWidth(Number(e.target.value))}
                    className="bg-slate-800 text-slate-200 text-xs rounded px-1.5 py-1 border border-slate-700"
                  >
                    <option value={2}>Thin</option>
                    <option value={4}>Medium</option>
                    <option value={8}>Bold</option>
                  </select>
                  <button
                    type="button"
                    onClick={onClearBoard}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-300 hover:text-white cursor-pointer"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span>Clear</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : stream.stageMode === 'code' ? (
          <div className="w-full h-full bg-slate-950 text-slate-100 flex flex-col p-4 sm:p-5 gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <Code2 className="w-4 h-4 text-blue-400 shrink-0" />
                {canControlStream ? (
                  <input
                    type="text"
                    value={localCodeTitle}
                    onChange={(e) => setLocalCodeTitle(e.target.value)}
                    className="bg-slate-900 border border-slate-700 rounded px-2.5 py-1 text-xs font-medium text-white w-64 max-w-full"
                  />
                ) : (
                  <span className="text-xs font-medium text-slate-200 truncate">
                    {codeState.title}
                  </span>
                )}
              </div>
              {canControlStream && (
                <button
                  type="button"
                  onClick={() => void handleRunCode()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 rounded-md hover:bg-emerald-700 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Run &amp; Broadcast Code</span>
                </button>
              )}
            </div>

            <div className="flex-1 grid grid-cols-1 md:grid-cols-12 gap-3 min-h-0">
              <textarea
                aria-label="Live lesson code editor"
                readOnly={!canControlStream}
                value={localCode}
                onChange={(e) => {
                  const next = e.target.value;
                  setLocalCode(next);
                  if (canControlStream) {
                    onUpdateCode({ title: localCodeTitle, code: next, output: localOutput });
                  }
                }}
                spellCheck={false}
                className="md:col-span-8 w-full h-full resize-none bg-slate-900 border border-slate-800 rounded-lg p-3 font-mono text-xs sm:text-sm text-sky-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              <div className="md:col-span-4 bg-slate-900 border border-slate-800 rounded-lg p-3 flex flex-col">
                <p className="text-xs font-medium text-slate-400 mb-2">Console Output</p>
                <pre className="flex-1 font-mono text-xs text-emerald-300 whitespace-pre-wrap overflow-auto">
                  {localOutput}
                </pre>
              </div>
            </div>
          </div>
        ) : (
          /* Camera / Screen Stage */
          <div className="relative w-full h-full bg-slate-950 flex items-center justify-center">
            {canControlStream && (localCamOn || localScreenOn) ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-contain"
              />
            ) : remoteMediaFrame ? (
              <img
                src={remoteMediaFrame}
                alt="Live presenter stream feed"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="text-center p-6 max-w-md space-y-2">
                <Video className="w-10 h-10 text-slate-500 mx-auto" />
                <p className="font-display text-base font-semibold text-white">
                  {canControlStream
                    ? 'Camera & Screen Share Ready'
                    : 'Presenter Video Feed Standby'}
                </p>
                <p className="text-xs text-slate-400">
                  {canControlStream
                    ? 'Use the Camera or Share Screen buttons above to broadcast live video frames to students.'
                    : 'The presenter has not enabled camera or screen capture yet.'}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Quick Quiz Builder (Admin / Me) */}
      {canControlStream && showPollForm && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-slate-900">
              Launch Live Concept Check Quiz
            </h3>
            <button
              type="button"
              onClick={() => setShowPollForm(false)}
              className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Close
            </button>
          </div>
          <input
            type="text"
            value={pollQuestion}
            onChange={(e) => setPollQuestion(e.target.value)}
            placeholder="Ask students a live question..."
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              value={pollOpt1}
              onChange={(e) => setPollOpt1(e.target.value)}
              placeholder="Option A"
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              value={pollOpt2}
              onChange={(e) => setPollOpt2(e.target.value)}
              placeholder="Option B"
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              value={pollOpt3}
              onChange={(e) => setPollOpt3(e.target.value)}
              placeholder="Option C (optional)"
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                onCreatePoll(pollQuestion, [pollOpt1, pollOpt2, pollOpt3]);
                setShowPollForm(false);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Push Quiz to Classroom</span>
            </button>
          </div>
        </div>
      )}

      {/* Active Live Poll Display */}
      {poll && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs text-slate-500">
                Live Concept Check · By {poll.createdBy} · {poll.totalVotes} responses
              </p>
              <h3 className="font-display text-base font-semibold text-slate-900 mt-0.5">
                {poll.question}
              </h3>
            </div>
            {canControlStream && poll.isOpen && (
              <button
                type="button"
                onClick={onClosePoll}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Close Poll
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {poll.options.map((opt) => {
              const pct = poll.totalVotes > 0 ? Math.round((opt.votes / poll.totalVotes) * 100) : 0;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={!poll.isOpen || hasVoted}
                  onClick={() => onVotePoll(opt.id)}
                  className="relative overflow-hidden text-left p-3 rounded-lg border border-slate-200 bg-slate-50 hover:border-blue-400 disabled:hover:border-slate-200 transition-colors cursor-pointer disabled:cursor-default"
                >
                  <div
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 bg-blue-100/80 transition-transform origin-left"
                    style={{ width: `${pct}%` }}
                  />
                  <div className="relative z-10 flex items-center justify-between gap-2 text-sm">
                    <span className="font-medium text-slate-900">{opt.text}</span>
                    <span className="font-mono text-xs tabular-nums text-slate-700">
                      {pct}% ({opt.votes})
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
