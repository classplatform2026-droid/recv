const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

export interface IceConfigResponse {
  iceServers: RTCIceServer[];
  hasTurn: boolean;
}

export async function fetchIceConfig(): Promise<IceConfigResponse> {
  try {
    const res = await fetch('/api/ice-config', { cache: 'no-store' });
    if (!res.ok) {
      return { iceServers: FALLBACK_ICE_SERVERS, hasTurn: false };
    }
    const data = (await res.json()) as Partial<IceConfigResponse>;
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      return {
        iceServers: data.iceServers,
        hasTurn: Boolean(data.hasTurn),
      };
    }
  } catch {
    // Fall back to default public STUN servers if API fetch fails
  }
  return { iceServers: FALLBACK_ICE_SERVERS, hasTurn: false };
}
