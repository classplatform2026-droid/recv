import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type { Socket } from 'socket.io-client';
import { fetchIceConfig } from '../lib/iceConfig';
import { createSignalingSocket } from '../lib/socket';
import {
  collectWebRtcStats,
  EMPTY_METRICS,
  type StatsSampleTracker,
} from '../lib/webrtcStats';
import type {
  FrameRatePreset,
  NetworkMetrics,
  ResolutionPreset,
  SessionInfo,
  StreamMeta,
  StreamState,
} from '../types/streaming';

export interface ReceiverHookState {
  socketConnected: boolean;
  session: SessionInfo | null;
  qrDataUrl: string | null;
  paired: boolean;
  mobileOnline: boolean;
  mobileDeviceName: string | null;
  streamState: StreamState;
  streamMeta: StreamMeta;
  remoteStream: MediaStream | null;
  audioEnabled: boolean;
  autoplayBlocked: boolean;
  resolutionPreset: ResolutionPreset;
  frameRate: FrameRatePreset;
  metrics: NetworkMetrics;
  hasTurn: boolean;
  errorMessage: string | null;
  statusBanner: string | null;
  secondsRemaining: number | null;
  connect: () => Promise<void>;
  disconnect: () => void;
  stopLive: () => void;
  toggleAudio: () => void;
  clearAutoplayBlocked: () => void;
  updateResolution: (preset: ResolutionPreset, frameRate?: FrameRatePreset) => void;
}

export function useReceiverSession(): ReceiverHookState {
  const [socketConnected, setSocketConnected] = useState(false);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [paired, setPaired] = useState(false);
  const [mobileOnline, setMobileOnline] = useState(false);
  const [mobileDeviceName, setMobileDeviceName] = useState<string | null>(null);
  const [streamState, setStreamState] = useState<StreamState>('idle');
  const [streamMeta, setStreamMeta] = useState<StreamMeta>({});
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [resolutionPreset, setResolutionPreset] = useState<ResolutionPreset>('auto');
  const [frameRate, setFrameRate] = useState<FrameRatePreset>(30);
  const [metrics, setMetrics] = useState<NetworkMetrics>(EMPTY_METRICS);
  const [hasTurn, setHasTurn] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [secondsRemaining, setSecondsRemaining] = useState<number | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const sessionRef = useRef<SessionInfo | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>([]);
  const pendingIceCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const statsTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const iceRetryCountRef = useRef(0);
  const statsTrackerRef = useRef<StatsSampleTracker>({ lastBytes: 0, lastTimestamp: 0 });

  sessionRef.current = session;

  const stopStatsPolling = useCallback(() => {
    if (statsTimerRef.current) {
      clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
    statsTrackerRef.current = { lastBytes: 0, lastTimestamp: 0 };
    setMetrics(EMPTY_METRICS);
  }, []);

  const closePeerConnection = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    stopStatsPolling();
    pendingIceCandidatesRef.current = [];
    iceRetryCountRef.current = 0;

    if (pcRef.current) {
      pcRef.current.ontrack = null;
      pcRef.current.onicecandidate = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }

    setRemoteStream(null);
    setAutoplayBlocked(false);
  }, [stopStatsPolling]);

  const startStatsPolling = useCallback(() => {
    if (statsTimerRef.current) {
      clearInterval(statsTimerRef.current);
    }
    statsTimerRef.current = setInterval(async () => {
      const pc = pcRef.current;
      if (!pc || pc.connectionState === 'closed') return;
      try {
        const next = await collectWebRtcStats(pc, 'inbound', statsTrackerRef.current);
        setMetrics(next);
      } catch {
        // Ignore transient stats errors while closing
      }
    }, 1500);
  }, []);

  const createPeerConnection = useCallback(() => {
    closePeerConnection();

    const pc = new RTCPeerConnection({
      iceServers: iceServersRef.current.length
        ? iceServersRef.current
        : [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
      iceCandidatePoolSize: 4,
    });

    const inboundStream = new MediaStream();

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        const stream = event.streams[0];
        stream.getTracks().forEach((track) => {
          if (!inboundStream.getTracks().some((t) => t.id === track.id)) {
            inboundStream.addTrack(track);
          }
        });
      } else {
        inboundStream.addTrack(event.track);
      }
      setRemoteStream(new MediaStream(inboundStream.getTracks()));
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && socketRef.current?.connected) {
        socketRef.current.emit('webrtc:ice-candidate', {
          candidate: event.candidate.toJSON(),
        });
      }
    };

    const handleConnectionChange = () => {
      const state = pc.connectionState;
      const iceState = pc.iceConnectionState;

      if (state === 'connected' || iceState === 'connected' || iceState === 'completed') {
        if (reconnectTimerRef.current) {
          clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = null;
        }
        iceRetryCountRef.current = 0;
        setStreamState('live');
        setErrorMessage(null);
        setStatusBanner(null);
        startStatsPolling();
      } else if (state === 'connecting' || iceState === 'checking') {
        setStreamState((prev) => (prev === 'live' ? 'reconnecting' : 'connecting'));
      } else if (iceState === 'disconnected' || state === 'disconnected') {
        setStreamState('reconnecting');
        setStatusBanner('Network blip detected. Attempting automatic ICE reconnection...');
        if (!reconnectTimerRef.current) {
          reconnectTimerRef.current = setTimeout(() => {
            reconnectTimerRef.current = null;
            if (
              pcRef.current === pc &&
              (pc.iceConnectionState === 'disconnected' || pc.connectionState === 'disconnected') &&
              iceRetryCountRef.current < 3
            ) {
              iceRetryCountRef.current += 1;
              socketRef.current?.emit('webrtc:request-offer', { iceRestart: true });
            }
          }, 2200);
        }
      } else if (state === 'failed' || iceState === 'failed') {
        if (iceRetryCountRef.current < 3) {
          iceRetryCountRef.current += 1;
          setStreamState('reconnecting');
          setStatusBanner(
            `WebRTC connection interrupted. Retrying ICE negotiation (${iceRetryCountRef.current}/3)...`
          );
          socketRef.current?.emit('webrtc:request-offer', { iceRestart: true });
        } else {
          setStreamState('error');
          setErrorMessage(
            'Peer-to-peer connection failed across networks. Check Wi-Fi firewall or configure a TURN server.'
          );
          stopStatsPolling();
        }
      } else if (state === 'closed') {
        stopStatsPolling();
      }
    };

    pc.onconnectionstatechange = handleConnectionChange;
    pc.oniceconnectionstatechange = handleConnectionChange;

    pcRef.current = pc;
    return pc;
  }, [closePeerConnection, startStatsPolling, stopStatsPolling]);

  useEffect(() => {
    let mounted = true;

    fetchIceConfig().then((cfg) => {
      if (!mounted) return;
      iceServersRef.current = cfg.iceServers;
      setHasTurn(cfg.hasTurn);
    });

    const socket = createSignalingSocket();
    socketRef.current = socket;

    socket.on('connect', () => {
      if (!mounted) return;
      setSocketConnected(true);
      setStatusBanner(null);

      // Rejoin existing session automatically after socket reconnection
      const current = sessionRef.current;
      if (current) {
        socket.emit(
          'host:rejoin-session',
          { sessionId: current.sessionId, hostSecret: current.hostSecret },
          (res: {
            ok: boolean;
            paired?: boolean;
            mobileOnline?: boolean;
            mobileDeviceName?: string | null;
            error?: string;
          }) => {
            if (!mounted) return;
            if (res.ok) {
              setPaired(Boolean(res.paired));
              setMobileOnline(Boolean(res.mobileOnline));
              if (res.mobileDeviceName) setMobileDeviceName(res.mobileDeviceName);
            } else {
              // Session expired on server during extended disconnect
              closePeerConnection();
              setSession(null);
              setQrDataUrl(null);
              setPaired(false);
              setMobileOnline(false);
              setStreamState('idle');
              setErrorMessage(res.error || 'Previous session expired. Click Connect to generate a new QR.');
            }
          }
        );
      }
    });

    socket.on('disconnect', () => {
      if (!mounted) return;
      setSocketConnected(false);
      if (sessionRef.current) {
        setStatusBanner('Signaling connection lost. Reconnecting automatically...');
      }
    });

    socket.on(
      'peer:joined',
      (payload: { sessionId: string; deviceName?: string }) => {
        if (!mounted) return;
        setPaired(true);
        setMobileOnline(true);
        setMobileDeviceName(payload.deviceName || 'Mobile Chrome');
        setErrorMessage(null);
        setStatusBanner(null);
        setStreamState((prev) => (prev === 'live' ? prev : 'idle'));
      }
    );

    socket.on('peer:disconnected', (payload: { reason?: string }) => {
      if (!mounted) return;
      closePeerConnection();
      setMobileOnline(false);
      setStreamState('stopped');
      setStreamMeta({});
      setStatusBanner(payload?.reason || 'Mobile browser closed or stopped sharing.');
    });

    socket.on(
      'stream:status',
      (payload: { state: StreamState; meta?: StreamMeta }) => {
        if (!mounted) return;
        const nextState = payload.state;
        setStreamMeta(payload.meta || {});
        if (nextState === 'stopped' || nextState === 'idle') {
          closePeerConnection();
          setStreamState(nextState);
          if (nextState === 'stopped') {
            setStatusBanner('Live streaming stopped from mobile device.');
          }
        } else if (nextState === 'error') {
          closePeerConnection();
          setStreamState('error');
          setErrorMessage(payload.meta?.errorMessage || 'Mobile screen capture failed.');
        } else {
          setStreamState(nextState);
          setErrorMessage(null);
          setStatusBanner(null);
        }
      }
    );

    socket.on(
      'webrtc:offer',
      async (payload: { sdp: RTCSessionDescriptionInit }) => {
        if (!mounted || !payload?.sdp) return;
        try {
          setStreamState('connecting');
          // Reuse existing PC on ICE restart if signalingState allows, otherwise create fresh
          let pc = pcRef.current;
          if (!pc || pc.signalingState === 'closed') {
            pc = createPeerConnection();
          }

          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));

          // Flush queued ICE candidates
          const queued = pendingIceCandidatesRef.current.splice(0);
          for (const candidate of queued) {
            await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => undefined);
          }

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit('webrtc:answer', { sdp: pc.localDescription });
        } catch (err) {
          setStreamState('error');
          setErrorMessage(
            err instanceof Error ? err.message : 'Failed to negotiate WebRTC connection.'
          );
        }
      }
    );

    socket.on(
      'webrtc:ice-candidate',
      async (payload: { candidate?: RTCIceCandidateInit }) => {
        if (!mounted || !payload?.candidate) return;
        const pc = pcRef.current;
        if (!pc || !pc.remoteDescription) {
          pendingIceCandidatesRef.current.push(payload.candidate);
          return;
        }
        try {
          await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        } catch {
          // Ignore stale candidates from prior negotiation rounds
        }
      }
    );

    socket.on('session:ended', (payload: { reason?: string }) => {
      if (!mounted) return;
      closePeerConnection();
      setSession(null);
      setQrDataUrl(null);
      setPaired(false);
      setMobileOnline(false);
      setMobileDeviceName(null);
      setStreamState('idle');
      setStreamMeta({});
      setStatusBanner(payload?.reason || 'Session ended.');
    });

    return () => {
      mounted = false;
      closePeerConnection();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [closePeerConnection, createPeerConnection]);

  // Countdown timer for unpaired QR token expiration
  useEffect(() => {
    if (!session || paired) {
      setSecondsRemaining(null);
      return;
    }

    const updateCountdown = () => {
      const diff = Math.max(0, Math.ceil((session.expiresAt - Date.now()) / 1000));
      setSecondsRemaining(diff);
      if (diff === 0 && !paired) {
        setSession(null);
        setQrDataUrl(null);
        setStatusBanner('QR pairing token expired. Click Connect to generate a new code.');
      }
    };

    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [session, paired]);

  const connect = useCallback(async () => {
    setErrorMessage(null);
    setStatusBanner(null);

    const cfg = await fetchIceConfig();
    iceServersRef.current = cfg.iceServers;
    setHasTurn(cfg.hasTurn);

    const socket = socketRef.current;
    if (!socket) return;
    if (!socket.connected) {
      socket.connect();
    }

    socket.emit(
      'host:create-session',
      async (res: {
        ok: boolean;
        sessionId?: string;
        token?: string;
        hostSecret?: string;
        expiresAt?: number;
        error?: string;
      }) => {
        if (!res.ok || !res.sessionId || !res.token || !res.hostSecret || !res.expiresAt) {
          setErrorMessage(res.error || 'Could not create pairing session.');
          return;
        }

        const pairingUrl = `${window.location.origin}/pair?s=${encodeURIComponent(
          res.sessionId
        )}&t=${encodeURIComponent(res.token)}`;

        try {
          const dataUrl = await QRCode.toDataURL(pairingUrl, {
            width: 300,
            margin: 2,
            errorCorrectionLevel: 'M',
            color: {
              dark: '#0F172A',
              light: '#FFFFFF',
            },
          });

          closePeerConnection();
          setPaired(false);
          setMobileOnline(false);
          setMobileDeviceName(null);
          setStreamState('idle');
          setStreamMeta({});
          setQrDataUrl(dataUrl);
          setSession({
            sessionId: res.sessionId,
            token: res.token,
            hostSecret: res.hostSecret,
            expiresAt: res.expiresAt,
            pairingUrl,
          });
        } catch {
          setErrorMessage('Failed to generate QR code image.');
        }
      }
    );
  }, [closePeerConnection]);

  const disconnect = useCallback(() => {
    const current = sessionRef.current;
    if (current && socketRef.current?.connected) {
      socketRef.current.emit('host:disconnect-session', { sessionId: current.sessionId });
    }
    closePeerConnection();
    setSession(null);
    setQrDataUrl(null);
    setPaired(false);
    setMobileOnline(false);
    setMobileDeviceName(null);
    setStreamState('idle');
    setStreamMeta({});
    setErrorMessage(null);
    setStatusBanner(null);
  }, [closePeerConnection]);

  const stopLive = useCallback(() => {
    if (socketRef.current?.connected) {
      socketRef.current.emit('host:stop-stream');
    }
    closePeerConnection();
    setStreamState('stopped');
    setStatusBanner('Stream stopped.');
  }, [closePeerConnection]);

  const toggleAudio = useCallback(() => {
    setAudioEnabled((prev) => {
      const next = !prev;
      setAutoplayBlocked(false);
      if (socketRef.current?.connected && paired) {
        socketRef.current.emit('host:request-settings', {
          preset: resolutionPreset,
          frameRate,
          audioEnabled: next,
        });
      }
      return next;
    });
  }, [frameRate, paired, resolutionPreset]);

  const clearAutoplayBlocked = useCallback(() => {
    setAutoplayBlocked(false);
  }, []);

  const updateResolution = useCallback(
    (preset: ResolutionPreset, nextFps?: FrameRatePreset) => {
      const resolvedFps = nextFps ?? frameRate;
      setResolutionPreset(preset);
      if (nextFps) setFrameRate(nextFps);
      if (socketRef.current?.connected && paired) {
        socketRef.current.emit('host:request-settings', {
          preset,
          frameRate: resolvedFps,
          audioEnabled,
        });
      }
    },
    [audioEnabled, frameRate, paired]
  );

  return {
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
  };
}
