# ScreenBridge — QR-Based Live Screen Streaming Web App

ScreenBridge is a browser-based, real-time QR-paired screen and audio streaming web application built with React, TypeScript, Tailwind CSS, Express, Socket.IO, and WebRTC.

## Features

- **Temporary Cryptographic QR Pairing**: Generates a short-lived, single-use pairing session and QR code on the PC Receiver Dashboard.
- **Direct WebRTC Streaming**: Streams live screen video and supported audio from Android Chrome (`navigator.mediaDevices.getDisplayMedia()`) directly to the PC browser via WebRTC.
- **Socket.IO Signaling Only**: Socket.IO handles pairing, session lifecycle, ICE candidates, SDP offers/answers, and live settings updates. Media flows over WebRTC (`RTCPeerConnection`).
- **STUN & TURN Support**: Configurable via environment variables (`STUN_URLS`, `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL`) served through `/api/ice-config`.
- **PC Receiver Controls**: Live preview stage, Audio ON/OFF, Fullscreen mode, Resolution (`Auto`, `1080p`, `720p`, `480p`) and Frame Rate (`30 fps`, `60 fps`) controls, Stop Live, Disconnect, and real-time `RTCStatsReport` network telemetry (bitrate, RTT latency, packet loss, ICE route).
- **Automatic Reconnection**: Socket.IO automatic session rejoin and WebRTC ICE restart on transient network drops.
- **Strict Browser-Only Boundaries**: No native app or APK, no screen recording or video saving, no recording history, and no background capture once Chrome or the sharing session closes.

---

## Requirements & Browser Compatibility

- **Node.js** `>= 20` (tested on Node `22.x` / `24.x`)
- **HTTPS** in production / LAN testing across separate devices (`getDisplayMedia()`, `getUserMedia()`, and `wss://` WebSockets require a secure context)
- **Desktop / ChromeOS Browsers (Chrome, Edge, Firefox)**: Full `getDisplayMedia()` screen + audio sharing and WebRTC receiving.
- **Mobile Browsers (Android Chrome / iOS Safari)**: Mobile browsers do **not** implement `navigator.mediaDevices.getDisplayMedia()` for web pages (Chromium Issue #40418135). ScreenBridge automatically detects this and provides live **Camera + Microphone** WebRTC streaming (`getUserMedia()`) on mobile Chrome, while enabling full **Screen Share** on supported desktop/ChromeOS browsers.

---

## Local Development

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Edit `.env` if you want to configure a TURN server or custom session TTL.

3. **Start the development server** (Express + Socket.IO + Vite on port `3000`):
   ```bash
   npm run dev
   ```

4. Open `http://localhost:3000` (or your HTTPS tunnel/proxy URL when testing from an Android phone).

---

## Testing Across Android Phone & PC on Local Wi-Fi (HTTPS Required)

Android Chrome blocks `navigator.mediaDevices.getDisplayMedia()` on plain `http://192.168.x.x` LAN IP addresses. To test between a real Android phone and PC:

1. Expose port `3000` over HTTPS using a tunnel or local TLS reverse proxy (for example: Cloudflare Tunnel, ngrok, or Caddy/Nginx with a trusted certificate).
2. Open the **HTTPS** URL on your PC browser.
3. Click **Connect** to generate the QR code (the QR link automatically uses your HTTPS origin).
4. Scan the QR code on your Android phone and open it in **Google Chrome**.
5. Tap **Start Live**, choose **Entire screen** or **A single app** (and audio sharing if prompted), and approve screen sharing.
6. Verify live video, audio toggle, resolution switching, fullscreen, and **Stop Live**.

---

## Production Build & Deployment

1. **Build the frontend**:
   ```bash
   npm run build
   ```

2. **Start the production server**:
   ```bash
   NODE_ENV=production npm start
   ```
   `server.ts` serves both the static `dist/` frontend and the Socket.IO / REST endpoints on `PORT` (default `3000`), with `app.set('trust proxy', 1)` enabled for reverse proxies.

3. **HTTPS & WSS Reverse Proxy (Nginx Example)**:
   ```nginx
   server {
       listen 443 ssl http2;
       server_name stream.example.com;

       ssl_certificate /etc/letsencrypt/live/stream.example.com/fullchain.pem;
       ssl_certificate_key /etc/letsencrypt/live/stream.example.com/privkey.pem;

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Upgrade $http_upgrade;
           proxy_set_header Connection "upgrade";
           proxy_set_header Host $host;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       }
   }
   ```

4. **TURN Server (Recommended for Mobile Networks)**:
   If the PC and Android phone are on different networks or behind symmetric NAT/firewalls, deploy a TURN server (such as `coturn`) and set `TURN_URL`, `TURN_USERNAME`, and `TURN_CREDENTIAL` in your production environment.

---

## API & Signaling Reference

- `GET /api/health` — Server health check and active session count
- `GET /api/ice-config` — Returns STUN/TURN ICE configuration for WebRTC
- `POST /api/session/verify` — Verifies a `{ sessionId, token }` pair
- Socket.IO (`/socket.io`):
  - `host:create-session` / `host:rejoin-session` / `host:disconnect-session`
  - `mobile:join`
  - `stream:status`, `host:request-settings`, `host:stop-stream`
  - `webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate`, `webrtc:request-offer`
