export interface LiveDevice {
  id: string;
  deviceCode: string | null;
  status: string;
  rickshawRegistration: string | null;

  lastSeen: string | null;
  lastHeartbeatAt: string | null;

  /** Most recent telemetry sample (by sample timestamp), if any. */
  telemetry: {
    timestamp: string;
    latitude: number | null;
    longitude: number | null;
    batteryLevel: number | null;
    isCharging: boolean | null;
    batteryTemperature: number | null;
    networkStrength: number | null;
    isOnline: boolean;
    currentlyPlaying: string | null;
    campaignId: string | null;
    playlistVersion: string | null;
  } | null;

  playbacksLast24h: number;
  lastPlayedAt: string | null;
}

export type DeviceLiveEvent =
  | { type: 'device.updated'; device: LiveDevice }
  | { type: 'device.removed'; deviceId: string };
