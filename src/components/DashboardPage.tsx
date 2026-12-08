import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Maximize2,
  Minimize2,
  Monitor,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Signal,
  Smartphone,
  Square,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useReceiverSession } from '../hooks/useReceiverSession';
import type { FrameRatePreset, NetworkQualityLevel, ResolutionPreset } from '../types/streaming';

interface DashboardPageProps {
  onNavigatePair: () => void;
}

function formatCountdown(seconds: number | null): string {
  if (seconds === null) return '--:--';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function getQualityDisplay(quality: NetworkQualityLevel): {
  label: string;
  colorClass: string;
} {
  switch (quality) {
    case 'excellent':
      return { label: 'Excellent', colorClass: 'text-emerald-600' };
    case 'good':
      return { label: 'Good', colorClass: 'text-emerald-600' };
    case 'fair':
      return { label: 'Fair', colorClass: 'text-amber-600' };
    case 'poor':
      return { label: 'Poor', colorClass: 'text-red-600' };
    default:
      return { label: 'Standby', colorClass: 'text-slate-500' };
  }
}

export function DashboardPage({ onNavigatePair }: DashboardPageProps) {
  const {
    socketConnected,
    session,
    qrDataUrl,
    paired,
    mobileOnline,
    mobileDeviceName,
    streamState,
    streamMeta,
    remoteStream,
    audioEnabled,
    autoplayBlocked,
    resolutionPreset,
    frameRate,
    metrics,
    hasTurn,
    errorMessage,
    statusBanner,
    secondsRemaining,
    connect,
    disconnect,
    stopLive,
    toggleAudio,
    clearAutoplayBlocked,
    updateResolution,
  } = useReceiverSession();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [localAutoplayBlocked, setLocalAutoplayBlocked] = useState(false);

  // Attach remote WebRTC MediaStream to video element and handle autoplay gracefully
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!remoteStream) {
      video.srcObject = null;
      setLocalAutoplayBlocked(false);
      return;
    }

    video.srcObject = remoteStream;
    video.muted = !audioEnabled;

    const attemptPlay = async () => {
      try {
        await video.play();
        setLocalAutoplayBlocked(false);
      } catch {
        // Browser blocked unmuted autoplay; fall back to muted play and prompt user to unmute
        video.muted = true;
        setLocalAutoplayBlocked(true);
        try {
          await video.play();
        } catch {
          // Wait for explicit user interaction
        }
      }
    };

    attemptPlay();
  }, [remoteStream, audioEnabled]);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const handleToggleFullscreen = async () => {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // Fullscreen denied or unsupported
    }
  };

  const handleUnlockAudio = async () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    setLocalAutoplayBlocked(false);
    clearAutoplayBlocked();
    if (!audioEnabled) {
      toggleAudio();
    }
    try {
      await video.play();
    } catch {
      // Ignore play error
    }
  };

  const handleCopyPairingUrl = async () => {
    if (!session?.pairingUrl) return;
    try {
      await navigator.clipboard.writeText(session.pairingUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const isStreaming =
    streamState === 'live' || streamState === 'connecting' || streamState === 'reconnecting';
  const qualityDisplay = getQualityDisplay(metrics.quality);

  const activeResolutionText =
    metrics.width && metrics.height
      ? `${metrics.width}×${metrics.height}`
      : streamMeta.width && streamMeta.height
        ? `${streamMeta.width}×${streamMeta.height}`
        : '--';

  const connectionStatusLabel = !session
    ? 'Disconnected'
    : !paired
      ? 'Waiting for QR Scan'
      : streamState === 'live'
        ? 'Live Streaming'
        : streamState === 'connecting'
          ? 'Negotiating WebRTC'
          : streamState === 'reconnecting'
            ? 'Reconnecting'
            : streamState === 'requesting-permission'
              ? 'Requesting Mobile Permission'
              : streamState === 'error'
                ? 'Connection Error'
                : mobileOnline
                  ? 'Paired · Ready'
                  : 'Mobile Offline';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark */}
          <a
            href="/"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display"
          >
            ScreenBridge
          </a>

          {/* Zone 2: Single-line navigation links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href="#receiver-stage"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Receiver
            </a>
            <a
              href="#how-it-works"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
            <a
              href="#permissions"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Permissions
            </a>
            <button
              type="button"
              onClick={onNavigatePair}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Mobile Pair Page
            </button>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            {!session ? (
              <button
                type="button"
                onClick={connect}
                className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                Connect
              </button>
            ) : (
              <button
                type="button"
                onClick={disconnect}
                className="px-4 py-2 text-sm font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
              >
                Disconnect
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-10">
        {/* Status / Error Alerts */}
        {(errorMessage || statusBanner) && (
          <div
            role="status"
            className={`flex items-start gap-3 px-4 py-3 rounded-xl border text-sm ${
              errorMessage
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <p className="font-medium leading-relaxed">{errorMessage || statusBanner}</p>
          </div>
        )}

        {/* Primary Workspace Grid */}
        <section
          id="receiver-stage"
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
        >
          {/* Left 8 Columns: Live Screen Preview Stage */}
          <div className="lg:col-span-8 flex flex-col bg-white border border-slate-200 rounded-2xl overflow-hidden">
            {/* Stage Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <Monitor className="w-5 h-5 text-slate-700 shrink-0" />
                <div className="min-w-0">
                  <h1 className="text-base font-semibold text-slate-900 truncate">
                    Live Screen Preview
                  </h1>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>{connectionStatusLabel}</span>
                    {streamMeta.captureMode && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{streamMeta.captureMode === 'camera' ? 'Camera' : 'Screen'}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums font-mono">{activeResolutionText}</span>
                    {metrics.fps !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums font-mono">{metrics.fps} fps</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Live Indicator & Stop Live Action */}
              <div className="flex items-center gap-3 shrink-0">
                {streamState === 'live' && (
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700">
                    <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
                    Live
                  </span>
                )}
                {isStreaming && (
                  <button
                    type="button"
                    onClick={stopLive}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    Stop Live
                  </button>
                )}
              </div>
            </div>

            {/* Video Stage */}
            <div
              ref={stageRef}
              className="relative bg-slate-950 aspect-video w-full flex items-center justify-center overflow-hidden"
            >
              <video
                ref={videoRef}
                playsInline
                autoPlay
                className={`w-full h-full object-contain transition-opacity duration-200 ${
                  remoteStream ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
              />

              {/* Autoplay Unmute Prompt */}
              {remoteStream && (localAutoplayBlocked || autoplayBlocked) && (
                <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20">
                  <button
                    type="button"
                    onClick={handleUnlockAudio}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-600 rounded-lg shadow-lg hover:bg-blue-700 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Volume2 className="w-4 h-4" />
                    Audio muted by browser — Click to Enable Sound
                  </button>
                </div>
              )}

              {/* Empty / Waiting Stage States */}
              {!remoteStream && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                  {!session ? (
                    <div className="max-w-md space-y-4">
                      <div className="w-12 h-12 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-slate-300">
                        <QrCode className="w-6 h-6" />
                      </div>
                      <h2 className="text-xl font-semibold text-white">
                        Ready to mirror your mobile screen
                      </h2>
                      <p className="text-sm text-slate-400 leading-relaxed">
                        Click Connect to generate a temporary QR pairing code. Scan it with Chrome
                        on your Android phone to stream live video and audio directly to this screen.
                      </p>
                      <button
                        type="button"
                        onClick={connect}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors cursor-pointer"
                      >
                        Connect Mobile Device
                      </button>
                    </div>
                  ) : !paired ? (
                    <div className="max-w-md space-y-3">
                      <div className="w-12 h-12 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-blue-400">
                        <Smartphone className="w-6 h-6" />
                      </div>
                      <h2 className="text-lg font-semibold text-white">
                        Scan the QR code with your Android phone
                      </h2>
                      <p className="text-sm text-slate-400 leading-relaxed">
                        Open your phone camera or Google Lens to scan the QR code on the right, then
                        open the pairing link in Android Chrome.
                      </p>
                    </div>
                  ) : (
                    <div className="max-w-md space-y-3">
                      <div className="w-12 h-12 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-emerald-400">
                        <Smartphone className="w-6 h-6" />
                      </div>
                      <h2 className="text-lg font-semibold text-white">
                        {streamState === 'requesting-permission'
                          ? 'Confirm screen permission on your phone'
                          : streamState === 'connecting'
                            ? 'Establishing direct WebRTC stream...'
                            : `${mobileDeviceName || 'Mobile'} is paired`}
                      </h2>
                      <p className="text-sm text-slate-400 leading-relaxed">
                        {streamState === 'requesting-permission'
                          ? 'Choose Entire screen or an app in Android Chrome and tap Share.'
                          : 'Tap Start Live on your paired phone browser to begin sharing screen and audio.'}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Bottom Controls Toolbar inside Stage */}
              <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-slate-950/90 via-slate-950/60 to-transparent px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {/* Audio ON/OFF */}
                  <button
                    type="button"
                    onClick={toggleAudio}
                    className={`inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      audioEnabled
                        ? 'bg-slate-900/90 border-slate-700 text-white hover:bg-slate-800'
                        : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {audioEnabled ? (
                      <Volume2 className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <VolumeX className="w-4 h-4 text-slate-400" />
                    )}
                    <span>{audioEnabled ? 'Audio On' : 'Audio Off'}</span>
                  </button>

                  {/* Resolution Preset */}
                  <label className="sr-only" htmlFor="pc-resolution-select">
                    Resolution preset
                  </label>
                  <select
                    id="pc-resolution-select"
                    value={resolutionPreset}
                    onChange={(e) => updateResolution(e.target.value as ResolutionPreset)}
                    className="px-3 py-2 text-xs font-medium bg-slate-900/90 text-white border border-slate-700 rounded-lg focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value="auto">Auto Quality</option>
                    <option value="1080p">1080p HD</option>
                    <option value="720p">720p Balanced</option>
                    <option value="480p">480p Data Saver</option>
                  </select>

                  {/* FPS Preset */}
                  <label className="sr-only" htmlFor="pc-fps-select">
                    Frame rate
                  </label>
                  <select
                    id="pc-fps-select"
                    value={frameRate}
                    onChange={(e) =>
                      updateResolution(resolutionPreset, Number(e.target.value) as FrameRatePreset)
                    }
                    className="px-3 py-2 text-xs font-medium bg-slate-900/90 text-white border border-slate-700 rounded-lg focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value={30}>30 fps</option>
                    <option value={60}>60 fps</option>
                  </select>
                </div>

                {/* Fullscreen */}
                <button
                  type="button"
                  onClick={handleToggleFullscreen}
                  className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium bg-slate-900/90 text-white border border-slate-700 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isFullscreen ? (
                    <>
                      <Minimize2 className="w-4 h-4" />
                      <span>Exit Fullscreen</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="w-4 h-4" />
                      <span>Fullscreen</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Right 4 Columns: QR Pairing & Network Telemetry */}
          <div className="lg:col-span-4 space-y-6">
            {/* QR Pairing Panel */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Mobile Pairing</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Temporary token · Direct WebRTC signaling
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                  {socketConnected ? (
                    <>
                      <Wifi className="w-4 h-4 text-emerald-600" />
                      <span>Signaling Ready</span>
                    </>
                  ) : (
                    <>
                      <WifiOff className="w-4 h-4 text-amber-600" />
                      <span>Offline</span>
                    </>
                  )}
                </span>
              </div>

              {!session ? (
                <div className="py-6 text-center space-y-4 border-t border-slate-100">
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Start a secure pairing session to generate a one-time QR code for your phone.
                  </p>
                  <button
                    type="button"
                    onClick={connect}
                    className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors cursor-pointer"
                  >
                    Connect & Generate QR
                  </button>
                </div>
              ) : !paired ? (
                <div className="space-y-4 border-t border-slate-100 pt-4">
                  {qrDataUrl && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col items-center">
                      <img
                        src={qrDataUrl}
                        alt="QR code to open pairing page on mobile Chrome"
                        className="w-52 h-52 rounded-lg bg-white p-2 border border-slate-200"
                      />
                      <div className="mt-3 flex items-center gap-2 text-xs text-slate-600">
                        <span>Expires in</span>
                        <span className="font-mono font-semibold tabular-nums text-slate-900">
                          {formatCountdown(secondsRemaining)}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyPairingUrl}
                      className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {copiedUrl ? (
                        <>
                          <Check className="w-4 h-4 text-emerald-600" />
                          <span>Copied Link</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4" />
                          <span>Copy Pair URL</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={connect}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>New QR</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4 border-t border-slate-100 pt-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs text-slate-500">Paired Device</p>
                      <p className="text-sm font-semibold text-slate-900 mt-0.5">
                        {mobileDeviceName || 'Android Chrome'}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">
                        Session <span className="font-mono">{session.sessionId}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{mobileOnline ? 'Connected' : 'Disconnected'}</span>
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    {isStreaming && (
                      <button
                        type="button"
                        onClick={stopLive}
                        className="py-2.5 px-3 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Stop Live
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={disconnect}
                      className={`py-2.5 px-3 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap cursor-pointer ${
                        isStreaming ? '' : 'col-span-2'
                      }`}
                    >
                      Disconnect Session
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Network Quality & Connection Telemetry */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">Connection Telemetry</h2>
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold ${qualityDisplay.colorClass}`}
                >
                  <Signal className="w-4 h-4" />
                  <span>{qualityDisplay.label}</span>
                </span>
              </div>

              <dl className="divide-y divide-slate-100 text-sm">
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Status</dt>
                  <dd className="font-medium text-slate-900 text-right">{connectionStatusLabel}</dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Video Bitrate</dt>
                  <dd className="font-mono tabular-nums font-medium text-slate-900">
                    {metrics.bitrateKbps !== null
                      ? metrics.bitrateKbps >= 1000
                        ? `${(metrics.bitrateKbps / 1000).toFixed(2)} Mbps`
                        : `${metrics.bitrateKbps} kbps`
                      : '--'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Round-Trip Latency</dt>
                  <dd className="font-mono tabular-nums font-medium text-slate-900">
                    {metrics.rttMs !== null ? `${metrics.rttMs} ms` : '--'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Packet Loss</dt>
                  <dd className="font-mono tabular-nums font-medium text-slate-900">
                    {metrics.packetLossPct !== null ? `${metrics.packetLossPct}%` : '--'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Audio Channel</dt>
                  <dd className="font-medium text-slate-900">
                    {!remoteStream
                      ? '--'
                      : streamMeta.hasAudio
                        ? audioEnabled && !streamMeta.audioMuted
                          ? 'Active'
                          : 'Muted'
                        : 'Video Only'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">ICE Transport</dt>
                  <dd className="font-medium text-slate-900">
                    {metrics.connectionType || (hasTurn ? 'STUN + TURN Ready' : 'STUN Ready')}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        {/* How It Works & Permission Transparency */}
        <section id="how-it-works" className="border-t border-slate-200 pt-8 space-y-6">
          <div className="max-w-2xl">
            <h2 className="text-xl font-semibold text-slate-900">
              How QR Live Screen Streaming Works
            </h2>
            <p className="text-sm text-slate-600 mt-1 leading-relaxed">
              Direct browser-to-browser streaming using standard WebRTC and Socket.IO signaling. No
              app installation, no video files saved, and full user permission control.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">01. Create Pairing Session</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Click Connect to issue a short-lived cryptographic QR token tied only to this browser
                receiver.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">02. Scan in Android Chrome</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Scan the QR code from your Android phone to open the mobile pairing page over HTTPS.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">03. Grant Screen Permission</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Tap Start Live and approve Android Chrome&apos;s native screen and audio sharing prompt.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">04. Live P2P Mirroring</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Video and audio stream live via WebRTC. Closing Chrome or tapping Stop Live ends
                capture immediately.
              </p>
            </div>
          </div>
        </section>

        {/* Browser Permission & Privacy Boundaries */}
        <section
          id="permissions"
          className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col md:flex-row items-start justify-between gap-6"
        >
          <div className="flex items-start gap-4 max-w-3xl">
            <ShieldCheck className="w-6 h-6 text-blue-600 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <h3 className="text-base font-semibold text-slate-900">
                Browser-Based Streaming & Privacy Boundaries
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                ScreenBridge uses the browser&apos;s standard{' '}
                <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">
                  getDisplayMedia()
                </code>{' '}
                API. It never records video, never stores stream history, and cannot capture hidden
                screens in the background after Chrome or the sharing notification is closed.
              </p>
            </div>
          </div>
          <div className="text-xs text-slate-500 shrink-0 space-y-1">
            <p>Protocol: WebRTC + WSS Signaling</p>
            <p>Storage: Zero recording · Ephemeral tokens</p>
          </div>
        </section>
      </main>
    </div>
  );
}
