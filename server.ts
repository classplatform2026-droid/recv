import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const SESSION_TTL_MS = Math.max(60_000, Number(process.env.SESSION_TTL_MS) || 300_000);
const HOST_GRACE_PERIOD_MS = 30_000;

interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

interface SessionRecord {
  sessionId: string;
  token: string;
  hostSecret: string;
  hostSocketId: string | null;
  mobileSocketId: string | null;
  mobileDeviceName: string | null;
  paired: boolean;
  streamState: string;
  streamMeta: Record<string, unknown>;
  createdAt: number;
  expiresAt: number;
  lastActivityAt: number;
  hostDisconnectTimer: ReturnType<typeof setTimeout> | null;
}

function buildIceServers(): IceServerConfig[] {
  const rawStun =
    process.env.STUN_URLS || 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302';
  const stunUrls = rawStun
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);

  const servers: IceServerConfig[] = [];
  if (stunUrls.length > 0) {
    servers.push({ urls: stunUrls });
  }

  const turnUrl = process.env.TURN_URL?.trim();
  if (turnUrl) {
    const turnUrls = turnUrl
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);
    const turnConfig: IceServerConfig = { urls: turnUrls.length === 1 ? turnUrls[0] : turnUrls };
    if (process.env.TURN_USERNAME) {
      turnConfig.username = process.env.TURN_USERNAME;
    }
    if (process.env.TURN_CREDENTIAL) {
      turnConfig.credential = process.env.TURN_CREDENTIAL;
    }
    servers.push(turnConfig);
  }

  return servers;
}

function safeTimingEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getAllowedOrigins(): string[] | boolean {
  const configured = process.env.CORS_ORIGIN?.trim();
  if (!configured) {
    return true;
  }
  return configured
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  const httpServer = http.createServer(app);

  const io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    cors: {
      origin: getAllowedOrigins(),
      methods: ['GET', 'POST'],
    },
    pingInterval: 10_000,
    pingTimeout: 20_000,
    transports: ['websocket', 'polling'],
  });

  const sessions = new Map<string, SessionRecord>();
  const socketToSession = new Map<string, { sessionId: string; role: 'host' | 'mobile' }>();
  const createRateLimits = new Map<string, { count: number; resetAt: number }>();

  function isRateLimited(key: string): boolean {
    const now = Date.now();
    const record = createRateLimits.get(key);
    if (!record || now > record.resetAt) {
      createRateLimits.set(key, { count: 1, resetAt: now + 60_000 });
      return false;
    }
    if (record.count >= 30) {
      return true;
    }
    record.count += 1;
    return false;
  }

  function destroySession(sessionId: string, reason: string) {
    const session = sessions.get(sessionId);
    if (!session) return;
    if (session.hostDisconnectTimer) {
      clearTimeout(session.hostDisconnectTimer);
      session.hostDisconnectTimer = null;
    }
    io.to(sessionId).emit('session:ended', { sessionId, reason });
    if (session.hostSocketId) {
      socketToSession.delete(session.hostSocketId);
      io.sockets.sockets.get(session.hostSocketId)?.leave(sessionId);
    }
    if (session.mobileSocketId) {
      socketToSession.delete(session.mobileSocketId);
      io.sockets.sockets.get(session.mobileSocketId)?.leave(sessionId);
    }
    sessions.delete(sessionId);
  }

  // Periodic cleanup of expired unpaired or stale sessions
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [sessionId, session] of sessions.entries()) {
      const isUnpairedExpired = !session.paired && now > session.expiresAt;
      const isStale = now - session.lastActivityAt > 4 * 60 * 60 * 1000;
      if (isUnpairedExpired) {
        destroySession(sessionId, 'QR pairing token expired');
      } else if (isStale) {
        destroySession(sessionId, 'Session closed due to inactivity');
      }
    }
  }, 15_000);
  cleanupTimer.unref();

  // REST API Endpoints
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      timestamp: Date.now(),
      activeSessions: sessions.size,
      protocol: _req.protocol,
      secure: _req.secure,
    });
  });

  app.get('/api/ice-config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      iceServers: buildIceServers(),
      hasTurn: Boolean(process.env.TURN_URL?.trim()),
    });
  });

  app.post('/api/session/verify', (req, res) => {
    const body = req.body as { sessionId?: unknown; token?: unknown };
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
    const token = typeof body?.token === 'string' ? body.token.trim() : '';

    if (!sessionId || !token) {
      res.status(400).json({ valid: false, reason: 'Missing session ID or pairing token.' });
      return;
    }

    const session = sessions.get(sessionId);
    if (!session) {
      res.status(404).json({ valid: false, reason: 'Session not found or already disconnected.' });
      return;
    }

    if (!safeTimingEqual(session.token, token)) {
      res.status(403).json({ valid: false, reason: 'Invalid pairing token.' });
      return;
    }

    if (!session.paired && Date.now() > session.expiresAt) {
      destroySession(sessionId, 'QR pairing token expired');
      res.status(410).json({ valid: false, reason: 'QR pairing token has expired. Generate a new QR code on your PC.' });
      return;
    }

    res.json({
      valid: true,
      paired: session.paired,
      hostOnline: Boolean(session.hostSocketId),
      expiresAt: session.expiresAt,
    });
  });

  // Socket.IO Signaling Handlers
  io.on('connection', (socket: Socket) => {
    socket.on(
      'host:create-session',
      (
        ack?: (res: {
          ok: boolean;
          sessionId?: string;
          token?: string;
          hostSecret?: string;
          expiresAt?: number;
          error?: string;
        }) => void
      ) => {
        const clientIp = socket.handshake.address || socket.id;
        if (isRateLimited(clientIp)) {
          ack?.({ ok: false, error: 'Too many sessions created. Please wait a moment.' });
          return;
        }

        // Clean up any previous session owned by this host socket
        const prev = socketToSession.get(socket.id);
        if (prev && prev.role === 'host') {
          destroySession(prev.sessionId, 'Host started a new pairing session');
        }

        const sessionId = crypto.randomBytes(9).toString('base64url');
        const token = crypto.randomBytes(18).toString('base64url');
        const hostSecret = crypto.randomBytes(18).toString('base64url');
        const now = Date.now();
        const expiresAt = now + SESSION_TTL_MS;

        const session: SessionRecord = {
          sessionId,
          token,
          hostSecret,
          hostSocketId: socket.id,
          mobileSocketId: null,
          mobileDeviceName: null,
          paired: false,
          streamState: 'idle',
          streamMeta: {},
          createdAt: now,
          expiresAt,
          lastActivityAt: now,
          hostDisconnectTimer: null,
        };

        sessions.set(sessionId, session);
        socketToSession.set(socket.id, { sessionId, role: 'host' });
        socket.join(sessionId);

        ack?.({
          ok: true,
          sessionId,
          token,
          hostSecret,
          expiresAt,
        });
      }
    );

    socket.on(
      'host:rejoin-session',
      (
        payload: { sessionId?: string; hostSecret?: string },
        ack?: (res: {
          ok: boolean;
          paired?: boolean;
          mobileOnline?: boolean;
          mobileDeviceName?: string | null;
          streamState?: string;
          expiresAt?: number;
          error?: string;
        }) => void
      ) => {
        const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : '';
        const hostSecret = typeof payload?.hostSecret === 'string' ? payload.hostSecret.trim() : '';

        const session = sessions.get(sessionId);
        if (!session || !safeTimingEqual(session.hostSecret, hostSecret)) {
          ack?.({ ok: false, error: 'Session expired or invalid.' });
          return;
        }

        if (session.hostDisconnectTimer) {
          clearTimeout(session.hostDisconnectTimer);
          session.hostDisconnectTimer = null;
        }

        if (session.hostSocketId && session.hostSocketId !== socket.id) {
          socketToSession.delete(session.hostSocketId);
        }

        session.hostSocketId = socket.id;
        session.lastActivityAt = Date.now();
        socketToSession.set(socket.id, { sessionId, role: 'host' });
        socket.join(sessionId);

        if (session.mobileSocketId) {
          io.to(session.mobileSocketId).emit('host:reconnected', { sessionId });
        }

        ack?.({
          ok: true,
          paired: session.paired,
          mobileOnline: Boolean(session.mobileSocketId),
          mobileDeviceName: session.mobileDeviceName,
          streamState: session.streamState,
          expiresAt: session.expiresAt,
        });
      }
    );

    socket.on('host:disconnect-session', (payload?: { sessionId?: string }) => {
      const mapping = socketToSession.get(socket.id);
      const sessionId = payload?.sessionId || mapping?.sessionId;
      if (!sessionId) return;
      const session = sessions.get(sessionId);
      if (session && session.hostSocketId === socket.id) {
        destroySession(sessionId, 'Host disconnected the session');
      }
    });

    socket.on(
      'mobile:join',
      (
        payload: { sessionId?: string; token?: string; deviceName?: string },
        ack?: (res: {
          ok: boolean;
          hostOnline?: boolean;
          error?: string;
          code?: string;
        }) => void
      ) => {
        const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : '';
        const token = typeof payload?.token === 'string' ? payload.token.trim() : '';
        const rawDevice =
          typeof payload?.deviceName === 'string' ? payload.deviceName.trim().slice(0, 64) : 'Mobile Browser';

        if (!sessionId || !token) {
          ack?.({ ok: false, code: 'INVALID_PARAMS', error: 'Missing pairing parameters.' });
          return;
        }

        const session = sessions.get(sessionId);
        if (!session) {
          ack?.({
            ok: false,
            code: 'SESSION_NOT_FOUND',
            error: 'Pairing session not found or disconnected by PC.',
          });
          return;
        }

        if (!safeTimingEqual(session.token, token)) {
          ack?.({
            ok: false,
            code: 'INVALID_TOKEN',
            error: 'Invalid pairing token. Please re-scan the QR code.',
          });
          return;
        }

        if (!session.paired && Date.now() > session.expiresAt) {
          destroySession(sessionId, 'QR pairing token expired');
          ack?.({
            ok: false,
            code: 'TOKEN_EXPIRED',
            error: 'This QR code has expired. Generate a new QR code on your PC.',
          });
          return;
        }

        // Prevent hijacking by a second active mobile device while one is currently connected
        if (
          session.mobileSocketId &&
          session.mobileSocketId !== socket.id &&
          io.sockets.sockets.has(session.mobileSocketId)
        ) {
          ack?.({
            ok: false,
            code: 'ALREADY_PAIRED',
            error: 'Another mobile device is already paired to this session.',
          });
          return;
        }

        session.mobileSocketId = socket.id;
        session.mobileDeviceName = rawDevice || 'Mobile Chrome';
        session.paired = true;
        session.lastActivityAt = Date.now();
        socketToSession.set(socket.id, { sessionId, role: 'mobile' });
        socket.join(sessionId);

        if (session.hostSocketId) {
          io.to(session.hostSocketId).emit('peer:joined', {
            sessionId,
            deviceName: session.mobileDeviceName,
            pairedAt: Date.now(),
          });
        }

        ack?.({
          ok: true,
          hostOnline: Boolean(session.hostSocketId),
        });
      }
    );

    socket.on(
      'stream:status',
      (payload: {
        sessionId?: string;
        state?: string;
        meta?: Record<string, unknown>;
      }) => {
        const mapping = socketToSession.get(socket.id);
        if (!mapping || mapping.role !== 'mobile') return;
        const session = sessions.get(mapping.sessionId);
        if (!session || session.mobileSocketId !== socket.id) return;

        session.streamState = typeof payload?.state === 'string' ? payload.state : 'idle';
        session.streamMeta = payload?.meta && typeof payload.meta === 'object' ? payload.meta : {};
        session.lastActivityAt = Date.now();

        if (session.hostSocketId) {
          io.to(session.hostSocketId).emit('stream:status', {
            sessionId: session.sessionId,
            state: session.streamState,
            meta: session.streamMeta,
          });
        }
      }
    );

    socket.on('host:request-settings', (payload: Record<string, unknown>) => {
      const mapping = socketToSession.get(socket.id);
      if (!mapping || mapping.role !== 'host') return;
      const session = sessions.get(mapping.sessionId);
      if (!session || session.hostSocketId !== socket.id) return;

      session.lastActivityAt = Date.now();
      if (session.mobileSocketId) {
        io.to(session.mobileSocketId).emit('host:request-settings', payload);
      }
    });

    socket.on('host:stop-stream', () => {
      const mapping = socketToSession.get(socket.id);
      if (!mapping || mapping.role !== 'host') return;
      const session = sessions.get(mapping.sessionId);
      if (!session || session.hostSocketId !== socket.id) return;

      session.streamState = 'stopped';
      session.lastActivityAt = Date.now();
      if (session.mobileSocketId) {
        io.to(session.mobileSocketId).emit('host:stop-stream', { sessionId: session.sessionId });
      }
    });

    // WebRTC Signaling Relay (Offer, Answer, ICE Candidate, Renegotiate)
    socket.on('webrtc:offer', (payload: { sdp: unknown }) => {
      const mapping = socketToSession.get(socket.id);
      if (!mapping) return;
      const session = sessions.get(mapping.sessionId);
      if (!session) return;

      session.lastActivityAt = Date.now();
      const targetSocketId =
        mapping.role === 'mobile' ? session.hostSocketId : session.mobileSocketId;
      if (targetSocketId) {
        io.to(targetSocketId).emit('webrtc:offer', {
          sessionId: session.sessionId,
          sdp: payload?.sdp,
          from: mapping.role,
        });
      }
    });

    socket.on('webrtc:answer', (payload: { sdp: unknown }) => {
      const mapping = socketToSession.get(socket.id);
      if (!mapping) return;
      const session = sessions.get(mapping.sessionId);
      if (!session) return;

      session.lastActivityAt = Date.now();
      const targetSocketId =
        mapping.role === 'host' ? session.mobileSocketId : session.hostSocketId;
      if (targetSocketId) {
        io.to(targetSocketId).emit('webrtc:answer', {
          sessionId: session.sessionId,
          sdp: payload?.sdp,
          from: mapping.role,
        });
      }
    });

    socket.on('webrtc:ice-candidate', (payload: { candidate: unknown }) => {
      const mapping = socketToSession.get(socket.id);
      if (!mapping) return;
      const session = sessions.get(mapping.sessionId);
      if (!session) return;

      const targetSocketId =
        mapping.role === 'mobile' ? session.hostSocketId : session.mobileSocketId;
      if (targetSocketId) {
        io.to(targetSocketId).emit('webrtc:ice-candidate', {
          sessionId: session.sessionId,
          candidate: payload?.candidate,
          from: mapping.role,
        });
      }
    });

    socket.on('webrtc:request-offer', (payload?: { iceRestart?: boolean }) => {
      const mapping = socketToSession.get(socket.id);
      if (!mapping || mapping.role !== 'host') return;
      const session = sessions.get(mapping.sessionId);
      if (!session || !session.mobileSocketId) return;

      io.to(session.mobileSocketId).emit('webrtc:request-offer', {
        iceRestart: Boolean(payload?.iceRestart),
      });
    });

    socket.on('disconnect', () => {
      const mapping = socketToSession.get(socket.id);
      if (!mapping) return;
      socketToSession.delete(socket.id);

      const session = sessions.get(mapping.sessionId);
      if (!session) return;

      if (mapping.role === 'mobile' && session.mobileSocketId === socket.id) {
        session.mobileSocketId = null;
        session.streamState = 'stopped';
        if (session.hostSocketId) {
          io.to(session.hostSocketId).emit('peer:disconnected', {
            sessionId: session.sessionId,
            reason: 'Mobile browser disconnected or closed.',
          });
        }
      } else if (mapping.role === 'host' && session.hostSocketId === socket.id) {
        session.hostSocketId = null;
        if (session.mobileSocketId) {
          io.to(session.mobileSocketId).emit('host:disconnected', {
            sessionId: session.sessionId,
          });
        }
        // Give host a brief grace window to reconnect automatically on flaky networks
        session.hostDisconnectTimer = setTimeout(() => {
          const current = sessions.get(mapping.sessionId);
          if (current && !current.hostSocketId) {
            destroySession(mapping.sessionId, 'PC Receiver disconnected');
          }
        }, HOST_GRACE_PERIOD_MS);
      }
    });
  });

  if (!IS_PRODUCTION) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: {
          server: httpServer,
          path: '/vite-hmr',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ScreenBridge server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
