import { Injectable, Logger } from '@nestjs/common';
import { DeviceStatus } from '@prisma/client';
import { Observable, Subject } from 'rxjs';
import { PrismaService } from 'src/prisma/prisma.service';
import { DeviceLiveEvent, LiveDevice } from './device-live.types';

const DAY_MS = 24 * 60 * 60 * 1000;

const DEVICE_SELECT = {
  id: true,
  deviceCode: true,
  status: true,
  lastSeen: true,
  lastHeartbeatAt: true,
  rickshaw: { select: { registrationNumber: true } },
} as const;

@Injectable()
export class DeviceLiveService {
  private readonly logger = new Logger(DeviceLiveService.name);
  private readonly events = new Subject<DeviceLiveEvent>();

  get stream$(): Observable<DeviceLiveEvent> {
    return this.events.asObservable();
  }

  /** Full snapshot used to hydrate the dashboard before the stream starts. */
  async getSnapshot(): Promise<LiveDevice[]> {
    const devices = await this.prisma.device.findMany({
      where: { status: { not: DeviceStatus.DECOMMISSIONED } },
      select: DEVICE_SELECT,
      orderBy: { createdAt: 'desc' },
    });

    if (!devices.length) return [];

    const ids = devices.map((d) => d.id);
    const since = new Date(Date.now() - DAY_MS);

    const [latestLogs, playCounts, lastPlays] = await Promise.all([
      this.prisma.deviceLog.findMany({
        where: { deviceId: { in: ids } },
        distinct: ['deviceId'],
        orderBy: [{ deviceId: 'asc' }, { timestamp: 'desc' }],
      }),
      this.prisma.playbackEvent.groupBy({
        by: ['deviceId'],
        where: { deviceId: { in: ids }, playedAt: { gte: since } },
        _count: { _all: true },
      }),
      this.prisma.playbackEvent.groupBy({
        by: ['deviceId'],
        where: { deviceId: { in: ids } },
        _max: { playedAt: true },
      }),
    ]);

    const logById = new Map(latestLogs.map((l) => [l.deviceId, l]));
    const countById = new Map(playCounts.map((p) => [p.deviceId, p._count._all]));
    const lastById = new Map(lastPlays.map((p) => [p.deviceId, p._max.playedAt]));

    return devices.map((d) =>
      this.toLiveDevice(d, logById.get(d.id), countById.get(d.id) ?? 0, lastById.get(d.id) ?? null),
    );
  }

  /** Re-reads one device and pushes it to every connected dashboard. */
  async publishDevice(deviceId: string): Promise<void> {
    // Never let dashboard problems break the player's sync upload.
    try {
      const device = await this.prisma.device.findUnique({
        where: { id: deviceId },
        select: DEVICE_SELECT,
      });
      if (!device) return;

      const [log, count, last] = await Promise.all([
        this.prisma.deviceLog.findFirst({
          where: { deviceId },
          orderBy: { timestamp: 'desc' },
        }),
        this.prisma.playbackEvent.count({
          where: { deviceId, playedAt: { gte: new Date(Date.now() - DAY_MS) } },
        }),
        this.prisma.playbackEvent.aggregate({
          where: { deviceId },
          _max: { playedAt: true },
        }),
      ]);

      this.events.next({
        type: 'device.updated',
        device: this.toLiveDevice(device, log, count, last._max.playedAt),
      });
    } catch (error) {
      this.logger.warn(`Live publish failed for device ${deviceId}: ${String(error)}`);
    }
  }

  constructor(private readonly prisma: PrismaService) {}

  private toLiveDevice(
    d: {
      id: string;
      deviceCode: string | null;
      status: string;
      lastSeen: Date | null;
      lastHeartbeatAt: Date | null;
      rickshaw: { registrationNumber: string } | null;
    },
    log:
      | {
          timestamp: Date;
          latitude: { toNumber(): number } | null;
          longitude: { toNumber(): number } | null;
          batteryLevel: number | null;
          isCharging: boolean | null;
          batteryTemperature: number | null;
          networkStrength: number | null;
          isOnline: boolean;
          currentlyPlaying: string | null;
          campaignId: string | null;
          playlistVersion: string | null;
        }
      | null
      | undefined,
    playbacksLast24h: number,
    lastPlayedAt: Date | null,
  ): LiveDevice {
    return {
      id: d.id,
      deviceCode: d.deviceCode,
      status: d.status,
      rickshawRegistration: d.rickshaw?.registrationNumber ?? null,
      lastSeen: d.lastSeen?.toISOString() ?? null,
      lastHeartbeatAt: d.lastHeartbeatAt?.toISOString() ?? null,
      telemetry: log
        ? {
            timestamp: log.timestamp.toISOString(),
            latitude: log.latitude?.toNumber() ?? null,
            longitude: log.longitude?.toNumber() ?? null,
            batteryLevel: log.batteryLevel,
            isCharging: log.isCharging,
            batteryTemperature: log.batteryTemperature,
            networkStrength: log.networkStrength,
            isOnline: log.isOnline,
            currentlyPlaying: log.currentlyPlaying,
            campaignId: log.campaignId,
            playlistVersion: log.playlistVersion,
          }
        : null,
      playbacksLast24h,
      lastPlayedAt: lastPlayedAt?.toISOString() ?? null,
    };
  }
}
