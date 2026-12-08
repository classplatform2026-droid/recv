import type { NetworkMetrics, NetworkQualityLevel } from '../types/streaming';

export interface StatsSampleTracker {
  lastBytes: number;
  lastTimestamp: number;
}

export const EMPTY_METRICS: NetworkMetrics = {
  quality: 'unknown',
  rttMs: null,
  packetLossPct: null,
  bitrateKbps: null,
  fps: null,
  width: null,
  height: null,
  connectionType: null,
};

function computeQuality(rttMs: number | null, packetLossPct: number | null): NetworkQualityLevel {
  if (rttMs === null && packetLossPct === null) return 'unknown';
  const rtt = rttMs ?? 50;
  const loss = packetLossPct ?? 0;

  if (rtt <= 60 && loss <= 0.5) return 'excellent';
  if (rtt <= 150 && loss <= 2.0) return 'good';
  if (rtt <= 300 && loss <= 5.0) return 'fair';
  return 'poor';
}

function formatCandidateType(type?: string): string | null {
  if (!type) return null;
  if (type === 'host') return 'Direct LAN';
  if (type === 'srflx' || type === 'prflx') return 'STUN P2P';
  if (type === 'relay') return 'TURN Relay';
  return type.toUpperCase();
}

export async function collectWebRtcStats(
  pc: RTCPeerConnection,
  direction: 'inbound' | 'outbound',
  tracker: StatsSampleTracker
): Promise<NetworkMetrics> {
  const report = await pc.getStats();

  let bytesNow = 0;
  let timestampNow = 0;
  let fps: number | null = null;
  let width: number | null = null;
  let height: number | null = null;
  let packetsLost = 0;
  let packetsTotal = 0;
  let rttMs: number | null = null;
  let nominatedPairId: string | null = null;
  let localCandidateId: string | null = null;

  const candidateTypes = new Map<string, string>();

  report.forEach((stat) => {
    if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') {
      const candidateStat = stat as RTCStats & { candidateType?: string };
      if (candidateStat.candidateType) {
        candidateTypes.set(stat.id, candidateStat.candidateType);
      }
    }

    if (stat.type === 'transport') {
      const t = stat as RTCStats & { selectedCandidatePairId?: string };
      if (t.selectedCandidatePairId) {
        nominatedPairId = t.selectedCandidatePairId;
      }
    }

    if (direction === 'inbound' && stat.type === 'inbound-rtp') {
      const rtp = stat as RTCInboundRtpStreamStats & {
        kind?: string;
        mediaType?: string;
        frameWidth?: number;
        frameHeight?: number;
        framesPerSecond?: number;
        packetsLost?: number;
        packetsReceived?: number;
        bytesReceived?: number;
      };
      if (rtp.kind === 'video' || rtp.mediaType === 'video') {
        bytesNow += rtp.bytesReceived ?? 0;
        timestampNow = Math.max(timestampNow, rtp.timestamp);
        if (typeof rtp.framesPerSecond === 'number') {
          fps = Math.round(rtp.framesPerSecond);
        }
        if (typeof rtp.frameWidth === 'number' && rtp.frameWidth > 0) {
          width = rtp.frameWidth;
        }
        if (typeof rtp.frameHeight === 'number' && rtp.frameHeight > 0) {
          height = rtp.frameHeight;
        }
        packetsLost += Math.max(0, rtp.packetsLost ?? 0);
        packetsTotal += (rtp.packetsReceived ?? 0) + Math.max(0, rtp.packetsLost ?? 0);
      }
    }

    if (direction === 'outbound' && stat.type === 'outbound-rtp') {
      const rtp = stat as RTCOutboundRtpStreamStats & {
        kind?: string;
        mediaType?: string;
        frameWidth?: number;
        frameHeight?: number;
        framesPerSecond?: number;
        bytesSent?: number;
      };
      if (rtp.kind === 'video' || rtp.mediaType === 'video') {
        bytesNow += rtp.bytesSent ?? 0;
        timestampNow = Math.max(timestampNow, rtp.timestamp);
        if (typeof rtp.framesPerSecond === 'number') {
          fps = Math.round(rtp.framesPerSecond);
        }
        if (typeof rtp.frameWidth === 'number' && rtp.frameWidth > 0) {
          width = rtp.frameWidth;
        }
        if (typeof rtp.frameHeight === 'number' && rtp.frameHeight > 0) {
          height = rtp.frameHeight;
        }
      }
    }
  });

  report.forEach((stat) => {
    if (stat.type === 'candidate-pair') {
      const pair = stat as RTCIceCandidatePairStats & {
        nominated?: boolean;
        state?: string;
        currentRoundTripTime?: number;
        localCandidateId?: string;
      };
      const isSelected =
        (nominatedPairId && pair.id === nominatedPairId) ||
        (pair.nominated && pair.state === 'succeeded');
      if (isSelected) {
        if (typeof pair.currentRoundTripTime === 'number') {
          rttMs = Math.round(pair.currentRoundTripTime * 1000);
        }
        if (pair.localCandidateId) {
          localCandidateId = pair.localCandidateId;
        }
      }
    }
  });

  let bitrateKbps: number | null = null;
  if (bytesNow > 0 && timestampNow > tracker.lastTimestamp && tracker.lastTimestamp > 0) {
    const deltaBytes = bytesNow - tracker.lastBytes;
    const deltaSec = (timestampNow - tracker.lastTimestamp) / 1000;
    if (deltaSec > 0 && deltaBytes >= 0) {
      bitrateKbps = Math.round((deltaBytes * 8) / deltaSec / 1000);
    }
  }
  tracker.lastBytes = bytesNow;
  tracker.lastTimestamp = timestampNow;

  const packetLossPct =
    packetsTotal > 0 ? Number(((packetsLost / packetsTotal) * 100).toFixed(2)) : null;

  const connectionType = localCandidateId
    ? formatCandidateType(candidateTypes.get(localCandidateId))
    : null;

  return {
    quality: computeQuality(rttMs, packetLossPct),
    rttMs,
    packetLossPct,
    bitrateKbps,
    fps,
    width,
    height,
    connectionType,
  };
}
