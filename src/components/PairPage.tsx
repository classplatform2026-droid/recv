import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Monitor,
  MonitorSmartphone,
  Play,
  RefreshCw,
  ShieldCheck,
  Signal,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useBroadcasterSession } from '../hooks/useBroadcasterSession';
import type { FrameRatePreset, ResolutionPreset } from '../types/streaming';

interface PairPageProps {
  sessionId: string | null;
  token: string | null;
  onBackToDashboard: () => void;
  onSubmitManualPair: (sessionId: string, token: string) => void;
}

export function PairPage({
  sessionId,
  token,
  onBackToDashboard,
  onSubmitManualPair,
}: PairPageProps) {
  const {
    socketConnected,
    pairingStatus,
    hostOnline,
    streamState,
    captureMode,
    cameraFacing,
    resolutionPreset,
    frameRate,
    audioEnabled,
    capturedAudioAvailable,
    displayMediaSupported,
    userMediaSupported,
    isSecureContext,
    isMobileBrowser,
    isInAppBrowser,
    localStream,
    metrics,
    errorMessage,
    statusMessage,
    setCaptureMode,
    startLive,
    stopLive,
    switchCamera,
    toggleAudio,
    updateResolution,
  } = useBroadcasterSession(sessionId, token);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const [manualSession, setManualSession] = useState(sessionId || '');
  const [manualToken, setManualToken] = useState(token || '');

  useEffect(() => {
    const video = previewVideoRef.current;
    if (!video) return;
    if (!localStream) {
      video.srcObject = null;
      return;
    }
    video.srcObject = localStream;
    video.muted = true;
    video.play().catch(() => undefined);
  }, [localStream]);

  const isLive =
    streamState === 'live' ||
    streamState === 'connecting' ||
    streamState === 'reconnecting' ||
    streamState === 'requesting-permission';

  const activeSourceSupported =
    captureMode === 'screen' ? displayMediaSupported : userMediaSupported;

  const canStartLive =
    pairingStatus === 'paired' &&
    socketConnected &&
    isSecureContext &&
    activeSourceSupported &&
    !isLive;

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualSession.trim() || !manualToken.trim()) return;
    onSubmitManualPair(manualSession.trim(), manualToken.trim());
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col pb-28">
      {/* Compact Sticky Mobile Top App Bar */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToDashboard}
          className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center text-slate-700 hover:text-slate-900 rounded-lg cursor-pointer"
          aria-label="Back to PC Receiver"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <span className="text-base font-bold tracking-tight text-slate-900 truncate font-display">
          ScreenBridge Broadcaster
        </span>

        <span
          className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
            streamState === 'live'
              ? 'text-emerald-700'
              : pairingStatus === 'paired'
                ? 'text-blue-700'
                : 'text-slate-500'
          }`}
        >
          {streamState === 'live'
            ? 'Live'
            : pairingStatus === 'paired'
              ? 'Paired'
              : pairingStatus === 'verifying'
                ? 'Checking'
                : 'Unpaired'}
        </span>
      </header>

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-5 space-y-5">
        {/* Manual Pair Fallback if opened without QR params */}
        {(!sessionId || !token) && (
          <form
            onSubmit={handleManualSubmit}
            className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
          >
            <div>
              <h1 className="text-lg font-semibold text-slate-900">Pair with PC Receiver</h1>
              <p className="text-sm text-slate-600 mt-1">
                Scan the QR code on your PC Dashboard with your phone camera, or enter the session
                parameters manually below.
              </p>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="manual-sid">
                  Session ID
                </label>
                <input
                  id="manual-sid"
                  type="text"
                  value={manualSession}
                  onChange={(e) => setManualSession(e.target.value)}
                  placeholder="Enter session ID"
                  className="w-full h-11 px-3 text-sm font-mono bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="manual-tok">
                  Pairing Token
                </label>
                <input
                  id="manual-tok"
                  type="text"
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  placeholder="Enter pairing token"
                  className="w-full h-11 px-3 text-sm font-mono bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>
            <button
              type="submit"
              className="w-full min-h-[48px] px-4 py-3 text-sm font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-colors cursor-pointer"
            >
              Join Session
            </button>
          </form>
        )}

        {/* HTTPS Warning */}
        {!isSecureContext && (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-start gap-3 text-red-900">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
            <div className="space-y-1 text-sm">
              <p className="font-semibold">HTTPS Required for Media Capture</p>
              <p className="text-red-800 leading-relaxed">
                Mobile browsers block screen, camera, and microphone access on plain HTTP links.
                Open this QR URL over HTTPS.
              </p>
            </div>
          </div>
        )}

        {/* In-App WebView Notice */}
        {isSecureContext && isInAppBrowser && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-amber-950">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-amber-600" />
            <div className="space-y-1 text-sm">
              <p className="font-semibold">Opened Inside an In-App Browser</p>
              <p className="text-amber-900 leading-relaxed">
                For reliable WebRTC streaming, tap the menu icon and choose{' '}
                <strong>Open in Chrome</strong>.
              </p>
            </div>
          </div>
        )}

        {/* Honest Browser Platform Notice for Android Chrome getDisplayMedia */}
        {isSecureContext && !displayMediaSupported && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-amber-950">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-amber-600" />
            <div className="space-y-1.5 text-sm">
              <p className="font-semibold">
                {isMobileBrowser
                  ? 'Mobile Browsers Do Not Expose Screen Capture'
                  : 'Screen Capture Unsupported in This Browser'}
              </p>
              <p className="text-amber-900 leading-relaxed">
                {isMobileBrowser
                  ? 'Google Chrome on Android (and iOS Safari) does not implement navigator.mediaDevices.getDisplayMedia() for web pages. You can stream live Camera + Mic to your PC below, or open this link in a desktop/Chromebook browser for full screen sharing.'
                  : 'This browser does not expose getDisplayMedia(). Use desktop Chrome, Edge, or Firefox for screen sharing, or switch to Camera + Mic mode below.'}
              </p>
            </div>
          </div>
        )}

        {/* Error / Status Messages */}
        {(errorMessage || statusMessage) && (
          <div
            role="status"
            className={`rounded-2xl p-4 border flex items-start gap-3 text-sm ${
              errorMessage
                ? 'bg-red-50 border-red-200 text-red-900'
                : 'bg-blue-50 border-blue-200 text-blue-900'
            }`}
          >
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <p className="font-medium leading-relaxed">{errorMessage || statusMessage}</p>
          </div>
        )}

        {/* Pairing Status Summary */}
        {sessionId && token && (
          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center shrink-0 text-slate-700">
                  <MonitorSmartphone className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-base font-semibold text-slate-900">
                    {pairingStatus === 'paired'
                      ? 'Connected to PC Receiver'
                      : pairingStatus === 'verifying'
                        ? 'Verifying QR Pairing Token...'
                        : pairingStatus === 'ended'
                          ? 'Session Disconnected'
                          : 'Pairing Unavailable'}
                  </h1>
                  <p className="text-xs text-slate-500 mt-1">
                    Session <span className="font-mono">{sessionId}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{hostOnline ? 'PC Receiver Online' : 'Waiting for PC'}</span>
                  </p>
                </div>
              </div>
              {pairingStatus === 'paired' && (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              )}
            </div>

            {/* Active Stream Stats & Local Preview */}
            {localStream && (
              <div className="border-t border-slate-100 pt-4 space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                    <Signal className="w-4 h-4" />
                    <span>
                      {streamState === 'live' ? 'Streaming Live' : 'Negotiating WebRTC'}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums">
                    {metrics.bitrateKbps ? `${metrics.bitrateKbps} kbps` : '--'}
                    {metrics.rttMs !== null ? ` · ${metrics.rttMs} ms` : ''}
                  </span>
                </div>
                <div className="bg-slate-950 rounded-xl overflow-hidden aspect-video max-h-52 flex items-center justify-center">
                  <video
                    ref={previewVideoRef}
                    muted
                    playsInline
                    autoPlay
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-slate-500">
                    Audio:{' '}
                    {capturedAudioAvailable
                      ? audioEnabled
                        ? 'Active'
                        : 'Muted'
                      : 'Not shared'}
                  </p>
                  {captureMode === 'camera' && (
                    <button
                      type="button"
                      onClick={switchCamera}
                      className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>
                        {cameraFacing === 'environment' ? 'Switch to Front' : 'Switch to Rear'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Touch-First Source & Stream Settings */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
          <h2 className="text-base font-semibold text-slate-900">Stream Source & Settings</h2>

          {/* Source Mode Selector */}
          <div className="space-y-2">
            <p className="text-sm font-medium text-slate-900">Broadcast Source</p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isLive || !displayMediaSupported}
                onClick={() => setCaptureMode('screen')}
                className={`min-h-[52px] px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${
                  captureMode === 'screen'
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Monitor className="w-4 h-4 shrink-0" />
                  <span>Screen Share</span>
                </div>
                <p
                  className={`text-[11px] mt-0.5 ${
                    captureMode === 'screen' ? 'text-blue-100' : 'text-slate-500'
                  }`}
                >
                  {displayMediaSupported ? 'getDisplayMedia()' : 'Desktop browsers only'}
                </p>
              </button>

              <button
                type="button"
                disabled={isLive || !userMediaSupported}
                onClick={() => setCaptureMode('camera')}
                className={`min-h-[52px] px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${
                  captureMode === 'camera'
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Camera className="w-4 h-4 shrink-0" />
                  <span>Camera + Mic</span>
                </div>
                <p
                  className={`text-[11px] mt-0.5 ${
                    captureMode === 'camera' ? 'text-blue-100' : 'text-slate-500'
                  }`}
                >
                  {userMediaSupported ? 'Works on Android Chrome' : 'Unavailable'}
                </p>
              </button>
            </div>
          </div>

          {/* Audio ON/OFF Touch Control */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-slate-900">Share Audio</p>
              <p className="text-xs text-slate-500">
                {captureMode === 'screen'
                  ? 'Include supported system or tab audio when prompted'
                  : 'Stream microphone audio alongside camera video'}
              </p>
            </div>
            <button
              type="button"
              onClick={toggleAudio}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                audioEnabled
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              {audioEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              <span>{audioEnabled ? 'Audio On' : 'Audio Off'}</span>
            </button>
          </div>

          {/* Resolution Presets */}
          <div className="space-y-2">
            <p className="text-sm font-medium text-slate-900">Resolution</p>
            <div className="grid grid-cols-4 gap-2">
              {(['auto', '1080p', '720p', '480p'] as ResolutionPreset[]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => updateResolution(preset)}
                  className={`min-h-[44px] px-2 py-2 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                    resolutionPreset === preset
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {preset === 'auto' ? 'Auto' : preset}
                </button>
              ))}
            </div>
          </div>

          {/* Frame Rate Presets */}
          <div className="space-y-2">
            <p className="text-sm font-medium text-slate-900">Frame Rate</p>
            <div className="grid grid-cols-2 gap-2">
              {([30, 60] as FrameRatePreset[]).map((fps) => (
                <button
                  key={fps}
                  type="button"
                  onClick={() => updateResolution(resolutionPreset, fps)}
                  className={`min-h-[44px] px-3 py-2 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                    frameRate === fps
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {fps} fps
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Browser Permission Instructions */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-blue-600 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900">Browser Permission Guide</h2>
          </div>
          <ol className="space-y-2 text-sm text-slate-600 list-decimal list-inside leading-relaxed">
            <li>
              Tap <strong className="text-slate-900">Start Live</strong> below and grant your
              browser&apos;s permission prompt when asked.
            </li>
            <li>
              <strong className="text-slate-900">Screen Share</strong> uses{' '}
              <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded">
                getDisplayMedia()
              </code>{' '}
              (available on desktop Chrome, Edge, Firefox, and ChromeOS).{' '}
              <strong className="text-slate-900">Camera + Mic</strong> uses{' '}
              <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded">
                getUserMedia()
              </code>{' '}
              (supported on Android Chrome).
            </li>
            <li>
              Streaming runs live over WebRTC with zero recording. Closing the browser or tapping{' '}
              <strong className="text-slate-900">Stop Live</strong> ends streaming immediately.
            </li>
          </ol>
        </section>
      </main>

      {/* Bottom Thumb Zone Sticky Action Bar */}
      <div className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 px-4 py-3">
        <div className="max-w-2xl mx-auto">
          {!isLive ? (
            <button
              type="button"
              disabled={!canStartLive}
              onClick={() => startLive()}
              className="w-full min-h-[52px] px-6 py-3 rounded-xl text-base font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:text-slate-500 transition-colors flex items-center justify-center gap-2.5 cursor-pointer disabled:cursor-not-allowed"
            >
              <Play className="w-5 h-5 fill-current" />
              <span>
                {captureMode === 'screen' ? 'Start Live Screen' : 'Start Live Camera'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopLive}
              className="w-full min-h-[52px] px-6 py-3 rounded-xl text-base font-semibold text-white bg-red-600 hover:bg-red-700 transition-colors flex items-center justify-center gap-2.5 cursor-pointer"
            >
              <Square className="w-5 h-5 fill-current" />
              <span>Stop Live</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
