export type ResolutionPreset = 'auto' | '1080p' | '720p' | '480p';

export type FrameRatePreset = 30 | 60;

export type StreamState =
  | 'idle'
  | 'requesting-permission'
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'stopped'
  | 'error';

export type NetworkQualityLevel = 'excellent' | 'good' | 'fair' | 'poor' | 'unknown';

export interface ResolutionConfig {
  preset: ResolutionPreset;
  maxWidth: number;
  maxHeight: number;
  frameRate: FrameRatePreset;
  maxBitrateBps: number;
}

export const RESOLUTION_CONFIGS: Record<ResolutionPreset, Omit<ResolutionConfig, 'frameRate'>> = {
  auto: {
    preset: 'auto',
    maxWidth: 1920,
    maxHeight: 1080,
    maxBitrateBps: 4_500_000,
  },
  '1080p': {
    preset: '1080p',
    maxWidth: 1920,
    maxHeight: 1080,
    maxBitrateBps: 5_000_000,
  },
  '720p': {
    preset: '720p',
    maxWidth: 1280,
    maxHeight: 720,
    maxBitrateBps: 2_500_000,
  },
  '480p': {
    preset: '480p',
    maxWidth: 854,
    maxHeight: 480,
    maxBitrateBps: 1_200_000,
  },
};

export type CaptureMode = 'screen' | 'camera';

export type CameraFacing = 'environment' | 'user';

export interface StreamMeta {
  captureMode?: CaptureMode;
  width?: number;
  height?: number;
  frameRate?: number;
  hasAudio?: boolean;
  audioMuted?: boolean;
  errorMessage?: string;
}

export interface NetworkMetrics {
  quality: NetworkQualityLevel;
  rttMs: number | null;
  packetLossPct: number | null;
  bitrateKbps: number | null;
  fps: number | null;
  width: number | null;
  height: number | null;
  connectionType: string | null;
}

export interface SessionInfo {
  sessionId: string;
  token: string;
  hostSecret: string;
  expiresAt: number;
  pairingUrl: string;
}

export interface StreamSettingsPayload {
  preset: ResolutionPreset;
  frameRate: FrameRatePreset;
  audioEnabled?: boolean;
}
