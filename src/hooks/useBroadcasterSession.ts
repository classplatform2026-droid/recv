import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { fetchIceConfig } from '../lib/iceConfig';
import { createSignalingSocket } from '../lib/socket';
import {
  collectWebRtcStats,
  EMPTY_METRICS,
  type StatsSampleTracker,
} from '../lib/webrtcStats';
import {
  RESOLUTION_CONFIGS,
  type CameraFacing,
  type CaptureMode,
  type FrameRatePreset,
  type NetworkMetrics,
  type ResolutionPreset,
  type StreamSettingsPayload,
  type StreamState,
} from '../types/streaming';

export interface BroadcasterHookState {
  socketConnected: boolean;
  pairingStatus: 'verifying' | 'paired' | 'invalid' | 'ended';
  hostOnline: boolean;
  streamState: StreamState;
  captureMode: CaptureMode;
  cameraFacing: CameraFacing;
  resolutionPreset: ResolutionPreset;
  frameRate: FrameRatePreset;
  audioEnabled: boolean;
  capturedAudioAvailable: boolean;
  displayMediaSupported: boolean;
  userMediaSupported: boolean;
  isSecureContext: boolean;
  isMobileBrowser: boolean;
  isInAppBrowser: boolean;
  localStream: MediaStream | null;
  metrics: NetworkMetrics;
  errorMessage: string | null;
  statusMessage: string | null;
  setCaptureMode: (mode: CaptureMode) => void;
  startLive: (overrideMode?: CaptureMode) => Promise<void>;
  stopLive: () => void;
  switchCamera: () => Promise<void>;
  toggleAudio: () => void;
  updateResolution: (preset: ResolutionPreset, fps?: FrameRatePreset) => Promise<void>;
}

function detectDeviceName(): string {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) {
    const match = ua.match(/Android\s[\d.]+;\s([^;)]+)/i);
    if (match?.[1]) return `${match[1].trim()} · Chrome`;
    return 'Android Chrome';
  }
  if (/iPhone|iPad/i.test(ua)) return 'iOS Browser';
  return 'Desktop Browser';
}

export function useBroadcasterSession(
  sessionId: string | null,
  token: string | null
): BroadcasterHookState {
  const isSecureContext = typeof window !== 'undefined' ? window.isSecureContext : true;
  const displayMediaSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');
  const userMediaSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isMobileBrowser = /Android|iPhone|iPad|iPod/i.test(ua);
  const isInAppBrowser = /; wv\)|FBAN|FBAV|Instagram|Line\/|MicroMessenger/i.test(ua);

  const [socketConnected, setSocketConnected] = useState(false);
  const [pairingStatus, setPairingStatus] = useState<'verifying' | 'paired' | 'invalid' | 'ended'>(
    sessionId && token ? 'verifying' : 'invalid'
  );
  const [hostOnline, setHostOnline] = useState(false);
  const [streamState, setStreamState] = useState<StreamState>('idle');
  const [captureMode, setCaptureMode] = useState<CaptureMode>(
    displayMediaSupported ? 'screen' : 'camera'
  );
  const [cameraFacing, setCameraFacing] = useState<CameraFacing>('environment');
  const [resolutionPreset, setResolutionPreset] = useState<ResolutionPreset>('auto');
  const [frameRate, setFrameRate] = useState<FrameRatePreset>(30);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [capturedAudioAvailable, setCapturedAudioAvailable] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [metrics, setMetrics] = useState<NetworkMetrics>(EMPTY_METRICS);
  const [errorMessage, setErrorMessage] = useState<string | null>(
    sessionId && token ? null : 'Missing pairing token. Scan the QR code on your PC Dashboard.'
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>([]);
  const pendingIceCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const statsTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const statsTrackerRef = useRef<StatsSampleTracker>({ lastBytes: 0, lastTimestamp: 0 });
  const resolutionRef = useRef<ResolutionPreset>('auto');
  const frameRateRef = useRef<FrameRatePreset>(30);
  const audioEnabledRef = useRef<boolean>(true);
  const captureModeRef = useRef<CaptureMode>(captureMode);
  const cameraFacingRef = useRef<CameraFacing>(cameraFacing);

  resolutionRef.current = resolutionPreset;
  frameRateRef.current = frameRate;
  audioEnabledRef.current = audioEnabled;
  captureModeRef.current = captureMode;
  cameraFacingRef.current = cameraFacing;

  const stopStatsPolling = useCallback(() => {
    if (statsTimerRef.current) {
      clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
    statsTrackerRef.current = { lastBytes: 0, lastTimestamp: 0 };
    setMetrics(EMPTY_METRICS);
  }, []);

  const cleanupCapture = useCallback(
    (notifyState: StreamState | null, reason?: string) => {
      stopStatsPolling();
      pendingIceCandidatesRef.current = [];

      if (pcRef.current) {
        pcRef.current.onicecandidate = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
        pcRef.current = null;
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => {
          track.onended = null;
          track.stop();
        });
        streamRef.current = null;
      }

      setLocalStream(null);
      setCapturedAudioAvailable(false);

      if (notifyState) {
        setStreamState(notifyState);
        if (reason) setStatusMessage(reason);
        socketRef.current?.emit('stream:status', {
          sessionId,
          state: notifyState,
          meta: reason ? { errorMessage: reason } : {},
        });
      }
    },
    [sessionId, stopStatsPolling]
  );

  const applySenderSettings = useCallback(
    async (preset: ResolutionPreset, fps: FrameRatePreset, nextAudioEnabled?: boolean) => {
      const stream = streamRef.current;
      const pc = pcRef.current;
      const cfg = RESOLUTION_CONFIGS[preset];

      if (stream) {
        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          try {
            await videoTrack.applyConstraints({
              width: { ideal: cfg.maxWidth, max: cfg.maxWidth },
              height: { ideal: cfg.maxHeight, max: cfg.maxHeight },
              frameRate: { ideal: fps, max: fps },
            });
          } catch {
            // Some browsers ignore dynamic resize constraints on active capture tracks
          }
        }
        if (typeof nextAudioEnabled === 'boolean') {
          stream.getAudioTracks().forEach((track) => {
            track.enabled = nextAudioEnabled;
          });
        }
      }

      if (pc) {
        const videoSender = pc
          .getSenders()
          .find((sender) => sender.track && sender.track.kind === 'video');
        if (videoSender) {
          try {
            const params = videoSender.getParameters();
            if (!params.encodings || params.encodings.length === 0) {
              params.encodings = [{}];
            }
            params.encodings[0].maxBitrate = cfg.maxBitrateBps;
            params.encodings[0].maxFramerate = fps;
            await videoSender.setParameters(params);
          } catch {
            // Ignore unsupported encoder parameter adjustments
          }
        }
      }
    },
    []
  );

  const startStatsPolling = useCallback(() => {
    if (statsTimerRef.current) clearInterval(statsTimerRef.current);
    statsTimerRef.current = setInterval(async () => {
      const pc = pcRef.current;
      if (!pc || pc.connectionState === 'closed') return;
      try {
        const next = await collectWebRtcStats(pc, 'outbound', statsTrackerRef.current);
        setMetrics(next);
      } catch {
        // Ignore transient stats error
      }
    }, 1500);
  }, []);

  const createAndSendOffer = useCallback(async (pc: RTCPeerConnection, iceRestart = false) => {
    const offer = await pc.createOffer({ iceRestart });
    await pc.setLocalDescription(offer);
    socketRef.current?.emit('webrtc:offer', { sdp: pc.localDescription });
  }, []);

  const establishPeerConnection = useCallback(
    async (stream: MediaStream, activeMode: CaptureMode) => {
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }

      const pc = new RTCPeerConnection({
        iceServers: iceServersRef.current.length
          ? iceServersRef.current
          : [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
        iceCandidatePoolSize: 4,
      });

      stream.getTracks().forEach((track) => {
        pc.addTrack(track, stream);
      });

      pc.onicecandidate = (event) => {
        if (event.candidate && socketRef.current?.connected) {
          socketRef.current.emit('webrtc:ice-candidate', {
            candidate: event.candidate.toJSON(),
          });
        }
      };

      const handleStateChange = () => {
        const state = pc.connectionState;
        const iceState = pc.iceConnectionState;

        if (state === 'connected' || iceState === 'connected' || iceState === 'completed') {
          setStreamState('live');
          setErrorMessage(null);
          setStatusMessage(
            activeMode === 'screen' ? 'Live screen stream active.' : 'Live camera stream active.'
          );
          const videoTrack = stream.getVideoTracks()[0];
          const settings = videoTrack?.getSettings();
          socketRef.current?.emit('stream:status', {
            sessionId,
            state: 'live',
            meta: {
              captureMode: activeMode,
              width: settings?.width,
              height: settings?.height,
              frameRate: settings?.frameRate ? Math.round(settings.frameRate) : frameRateRef.current,
              hasAudio: stream.getAudioTracks().length > 0,
              audioMuted: !audioEnabledRef.current,
            },
          });
          startStatsPolling();
        } else if (iceState === 'disconnected' || state === 'disconnected') {
          setStreamState('reconnecting');
          setStatusMessage('Connection interrupted. Attempting automatic ICE restart...');
          createAndSendOffer(pc, true).catch(() => undefined);
        } else if (state === 'failed' || iceState === 'failed') {
          setStreamState('reconnecting');
          createAndSendOffer(pc, true).catch(() => {
            setStreamState('error');
            setErrorMessage('Unable to reach PC browser over WebRTC.');
          });
        }
      };

      pc.onconnectionstatechange = handleStateChange;
      pc.oniceconnectionstatechange = handleStateChange;

      pcRef.current = pc;

      await applySenderSettings(
        resolutionRef.current,
        frameRateRef.current,
        audioEnabledRef.current
      );
      await createAndSendOffer(pc, false);
    },
    [applySenderSettings, createAndSendOffer, sessionId, startStatsPolling]
  );

  // Connect signaling & pre-fetch ICE servers
  useEffect(() => {
    if (!sessionId || !token) return;
    let mounted = true;

    fetchIceConfig().then((cfg) => {
      if (mounted) iceServersRef.current = cfg.iceServers;
    });

    const socket = createSignalingSocket();
    socketRef.current = socket;

    const joinSession = () => {
      socket.emit(
        'mobile:join',
        { sessionId, token, deviceName: detectDeviceName() },
        (res: { ok: boolean; hostOnline?: boolean; error?: string }) => {
          if (!mounted) return;
          if (res.ok) {
            setPairingStatus('paired');
            setHostOnline(Boolean(res.hostOnline));
            setErrorMessage(null);
          } else {
            setPairingStatus('invalid');
            setErrorMessage(res.error || 'Pairing token invalid or expired.');
            cleanupCapture(null);
          }
        }
      );
    };

    socket.on('connect', () => {
      if (!mounted) return;
      setSocketConnected(true);
      joinSession();
    });

    socket.on('disconnect', () => {
      if (!mounted) return;
      setSocketConnected(false);
    });

    socket.on('host:disconnected', () => {
      if (!mounted) return;
      setHostOnline(false);
      setStatusMessage('PC Receiver connection lost. Waiting for PC to reconnect...');
    });

    socket.on('host:reconnected', () => {
      if (!mounted) return;
      setHostOnline(true);
      setStatusMessage('PC Receiver reconnected.');
      if (streamRef.current && pcRef.current) {
        createAndSendOffer(pcRef.current, true).catch(() => undefined);
      }
    });

    socket.on('host:stop-stream', () => {
      if (!mounted) return;
      cleanupCapture('stopped', 'Streaming stopped from PC Dashboard.');
    });

    socket.on('host:request-settings', async (payload: StreamSettingsPayload) => {
      if (!mounted || !payload) return;
      if (payload.preset) setResolutionPreset(payload.preset);
      if (payload.frameRate) setFrameRate(payload.frameRate);
      if (typeof payload.audioEnabled === 'boolean') {
        setAudioEnabled(payload.audioEnabled);
      }
      await applySenderSettings(
        payload.preset || resolutionRef.current,
        payload.frameRate || frameRateRef.current,
        payload.audioEnabled
      );
    });

    socket.on('webrtc:answer', async (payload: { sdp?: RTCSessionDescriptionInit }) => {
      if (!mounted || !payload?.sdp || !pcRef.current) return;
      try {
        await pcRef.current.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const queued = pendingIceCandidatesRef.current.splice(0);
        for (const candidate of queued) {
          await pcRef.current.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => undefined);
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to apply remote WebRTC answer.');
      }
    });

    socket.on('webrtc:ice-candidate', async (payload: { candidate?: RTCIceCandidateInit }) => {
      if (!mounted || !payload?.candidate) return;
      const pc = pcRef.current;
      if (!pc || !pc.remoteDescription) {
        pendingIceCandidatesRef.current.push(payload.candidate);
        return;
      }
      try {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {
        // Ignore stale candidates
      }
    });

    socket.on('webrtc:request-offer', async (payload?: { iceRestart?: boolean }) => {
      if (!mounted || !pcRef.current || !streamRef.current) return;
      try {
        await createAndSendOffer(pcRef.current, Boolean(payload?.iceRestart));
      } catch {
        // Ignore failed renegotiation
      }
    });

    socket.on('session:ended', (payload?: { reason?: string }) => {
      if (!mounted) return;
      cleanupCapture(null);
      setPairingStatus('ended');
      setStreamState('stopped');
      setStatusMessage(payload?.reason || 'PC disconnected this pairing session.');
    });

    const handlePageHide = () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      socket.emit('stream:status', { sessionId, state: 'stopped', meta: {} });
    };
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      mounted = false;
      window.removeEventListener('pagehide', handlePageHide);
      cleanupCapture(null);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [applySenderSettings, cleanupCapture, createAndSendOffer, sessionId, token]);

  const startLive = useCallback(
    async (overrideMode?: CaptureMode) => {
      setErrorMessage(null);
      setStatusMessage(null);

      const activeMode = overrideMode || captureModeRef.current;
      if (overrideMode) {
        setCaptureMode(overrideMode);
      }

      if (!isSecureContext) {
        setStreamState('error');
        setErrorMessage('Live media capture requires a secure HTTPS URL.');
        return;
      }

      if (activeMode === 'screen' && !displayMediaSupported) {
        setStreamState('error');
        setErrorMessage(
          'Screen capture (getDisplayMedia) is not supported by mobile browsers such as Chrome on Android. Switch to Camera + Mic mode below, or open on a desktop browser.'
        );
        return;
      }

      if (activeMode === 'camera' && !userMediaSupported) {
        setStreamState('error');
        setErrorMessage('Camera/microphone capture is unavailable in this browser.');
        return;
      }

      const cfg = RESOLUTION_CONFIGS[resolutionRef.current];
      const fps = frameRateRef.current;

      setStreamState('requesting-permission');
      socketRef.current?.emit('stream:status', {
        sessionId,
        state: 'requesting-permission',
        meta: { captureMode: activeMode },
      });

      let stream: MediaStream;
      try {
        if (activeMode === 'screen') {
          // Synchronous call in click handler to preserve browser transient user activation
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: {
              width: { ideal: cfg.maxWidth },
              height: { ideal: cfg.maxHeight },
              frameRate: { ideal: fps },
            },
            audio: audioEnabledRef.current
              ? {
                  echoCancellation: false,
                  noiseSuppression: false,
                  autoGainControl: false,
                }
              : false,
          });
        } else {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: cameraFacingRef.current },
              width: { ideal: cfg.maxWidth },
              height: { ideal: cfg.maxHeight },
              frameRate: { ideal: fps },
            },
            audio: audioEnabledRef.current,
          });
        }
      } catch (err) {
        const domErr = err as DOMException;
        if (domErr?.name === 'OverconstrainedError') {
          try {
            stream =
              activeMode === 'screen'
                ? await navigator.mediaDevices.getDisplayMedia({
                    video: true,
                    audio: audioEnabledRef.current,
                  })
                : await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: cameraFacingRef.current },
                    audio: audioEnabledRef.current,
                  });
          } catch (fallbackErr) {
            const fbDom = fallbackErr as DOMException;
            const msg =
              fbDom?.name === 'NotAllowedError'
                ? 'Permission was declined or cancelled.'
                : fbDom?.message || 'Unable to start media capture.';
            setStreamState('error');
            setErrorMessage(msg);
            socketRef.current?.emit('stream:status', {
              sessionId,
              state: 'error',
              meta: { errorMessage: msg },
            });
            return;
          }
        } else {
          const msg =
            domErr?.name === 'NotAllowedError'
              ? activeMode === 'screen'
                ? 'Screen sharing permission was cancelled or denied. Tap Start Live and allow capture.'
                : 'Camera or microphone permission was denied. Allow access in Chrome site settings and try again.'
              : domErr?.name === 'NotSupportedError'
                ? 'Screen capture is not supported by this mobile browser. Use Camera + Mic mode or a desktop browser.'
                : domErr?.message || 'Failed to acquire media stream.';
          setStreamState('error');
          setErrorMessage(msg);
          socketRef.current?.emit('stream:status', {
            sessionId,
            state: 'error',
            meta: { errorMessage: msg },
          });
          return;
        }
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }

      streamRef.current = stream;
      setLocalStream(stream);
      const hasAudio = stream.getAudioTracks().length > 0;
      setCapturedAudioAvailable(hasAudio);

      if (!audioEnabledRef.current) {
        stream.getAudioTracks().forEach((t) => {
          t.enabled = false;
        });
      }

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          cleanupCapture('stopped', 'Capture session ended by browser or system.');
        };
      }

      setStreamState('connecting');
      socketRef.current?.emit('stream:status', {
        sessionId,
        state: 'connecting',
        meta: { captureMode: activeMode, hasAudio },
      });

      try {
        await establishPeerConnection(stream, activeMode);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to initialize WebRTC stream.';
        cleanupCapture('error', msg);
        setErrorMessage(msg);
      }
    },
    [
      cleanupCapture,
      displayMediaSupported,
      establishPeerConnection,
      isSecureContext,
      sessionId,
      userMediaSupported,
    ]
  );

  const switchCamera = useCallback(async () => {
    const nextFacing: CameraFacing =
      cameraFacingRef.current === 'environment' ? 'user' : 'environment';
    setCameraFacing(nextFacing);

    if (!streamRef.current || captureModeRef.current !== 'camera' || !userMediaSupported) {
      return;
    }

    const cfg = RESOLUTION_CONFIGS[resolutionRef.current];
    try {
      const newCamStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { exact: nextFacing },
          width: { ideal: cfg.maxWidth },
          height: { ideal: cfg.maxHeight },
          frameRate: { ideal: frameRateRef.current },
        },
        audio: false,
      });
      const newTrack = newCamStream.getVideoTracks()[0];
      if (!newTrack) return;

      const oldTrack = streamRef.current.getVideoTracks()[0];
      const videoSender = pcRef.current
        ?.getSenders()
        .find((s) => s.track && s.track.kind === 'video');

      if (videoSender) {
        await videoSender.replaceTrack(newTrack);
      }

      if (oldTrack) {
        streamRef.current.removeTrack(oldTrack);
        oldTrack.stop();
      }
      streamRef.current.addTrack(newTrack);
      newTrack.onended = () => {
        cleanupCapture('stopped', 'Camera capture ended.');
      };
      setLocalStream(new MediaStream(streamRef.current.getTracks()));
    } catch {
      // Fallback without exact constraint if device only has one camera
      try {
        const newCamStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: nextFacing },
          audio: false,
        });
        const newTrack = newCamStream.getVideoTracks()[0];
        if (!newTrack || !streamRef.current) return;
        const oldTrack = streamRef.current.getVideoTracks()[0];
        const videoSender = pcRef.current
          ?.getSenders()
          .find((s) => s.track && s.track.kind === 'video');
        if (videoSender) await videoSender.replaceTrack(newTrack);
        if (oldTrack) {
          streamRef.current.removeTrack(oldTrack);
          oldTrack.stop();
        }
        streamRef.current.addTrack(newTrack);
        setLocalStream(new MediaStream(streamRef.current.getTracks()));
      } catch {
        setErrorMessage('Could not switch camera on this device.');
      }
    }
  }, [cleanupCapture, userMediaSupported]);

  const stopLive = useCallback(() => {
    cleanupCapture('stopped', 'Live stream stopped.');
  }, [cleanupCapture]);

  const toggleAudio = useCallback(() => {
    setAudioEnabled((prev) => {
      const next = !prev;
      if (streamRef.current) {
        streamRef.current.getAudioTracks().forEach((track) => {
          track.enabled = next;
        });
      }
      socketRef.current?.emit('stream:status', {
        sessionId,
        state: streamRef.current ? 'live' : 'idle',
        meta: {
          captureMode: captureModeRef.current,
          hasAudio: (streamRef.current?.getAudioTracks().length ?? 0) > 0,
          audioMuted: !next,
        },
      });
      return next;
    });
  }, [sessionId]);

  const updateResolution = useCallback(
    async (preset: ResolutionPreset, fps?: FrameRatePreset) => {
      const nextFps = fps ?? frameRateRef.current;
      setResolutionPreset(preset);
      if (fps) setFrameRate(fps);
      await applySenderSettings(preset, nextFps);
    },
    [applySenderSettings]
  );

  return {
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
  };
}
