import { Injectable } from '@nestjs/common';
import { DeviceStatus, Prisma } from '@prisma/client';
import { Observable, Subject, interval, merge } from 'rxjs';
import { map } from 'rxjs/operators';
import { PrismaService } from '../../prisma/prisma.service';

const TELEMETRY_FRESHNESS_MS = 5 * 60 * 1000;

type DashboardStatus =
  | 'ACTIVE'
  | 'OFFLINE'
  | 'STALE'
  | 'NEVER_REPORTED'
  | 'PENDING'
  | 'MAINTENANCE'
  | 'DECOMMISSIONED';

export interface DeviceDashboardItem {
  id: string;
  deviceCode: string | null;
  serialNumber: string | null;
  simNumber: string | null;
  status: DashboardStatus;
  registeredStatus: DeviceStatus;
  createdAt: Date;
  lastSeen: Date | null;
  lastTelemetryAt: Date | null;
  playlistVersion: string | null;
  rickshaw: { registrationNumber: string; ownerName: string } | null;
  telemetry: {
    timestamp: Date;
    latitude: Prisma.Decimal | null;
    longitude: Prisma.Decimal | null;
    currentlyPlaying: string | null;
    batteryLevel: number | null;
    isCharging: boolean | null;
    batteryTemperature: number | null;
    networkStrength: number | null;
    isOnline: boolean;
    playlistVersion: string | null;
    playlistId: string | null;
    campaignId: string | null;
  } | null;
  playbackCountToday: number;
}

@Injectable()
export class DeviceMonitoringService {
  private readonly updates = new Subject<{ data: Record<string, unknown> }>();

  constructor(private readonly prisma: PrismaService) {}

  events(): Observable<{ data: Record<string, unknown> }> {
    const keepAlive = interval(20_000).pipe(
      map(() => ({ data: { type: 'keepalive' } as Record<string, unknown> })),
    );
    return merge(this.updates.asObservable(), keepAlive);
  }

  publishDeviceUpdate(deviceId: string): void {
    this.updates.next({
      data: {
        type: 'device.updated',
        deviceId,
        changedAt: new Date().toISOString(),
      },
    });
  }

  async getDashboard() {
    const now = Date.now();
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const devices = await this.prisma.device.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        deviceCode: true,
        serialNumber: true,
        simNumber: true,
        status: true,
        createdAt: true,
        lastSeen: true,
        lastTelemetryAt: true,
        playlistVersion: true,
        rickshaw: {
          select: {
            registrationNumber: true,
            ownerName: true,
          },
        },
        logs: {
          take: 1,
          orderBy: { timestamp: 'desc' },
          select: {
            timestamp: true,
            latitude: true,
            longitude: true,
            currentlyPlaying: true,
            batteryLevel: true,
            isCharging: true,
            batteryTemperature: true,
            networkStrength: true,
            isOnline: true,
            playlistVersion: true,
            playlistId: true,
            campaignId: true,
          },
        },
      },
    });

    const playbackCounts = await this.prisma.playbackEvent.groupBy({
      by: ['deviceId'],
      where: { playedAt: { gte: today } },
      _count: { _all: true },
    });
    const playbackCountByDevice = new Map(
      playbackCounts.map((item) => [item.deviceId, item._count._all]),
    );

    const items: DeviceDashboardItem[] = devices.map((device) => {
      const telemetry = device.logs[0] ?? null;
      const age = telemetry ? now - telemetry.timestamp.getTime() : null;
      let status: DashboardStatus;

      if (device.status === DeviceStatus.PENDING) status = 'PENDING';
      else if (device.status === DeviceStatus.MAINTENANCE) status = 'MAINTENANCE';
      else if (device.status === DeviceStatus.DECOMMISSIONED) status = 'DECOMMISSIONED';
      else if (!telemetry) status = 'NEVER_REPORTED';
      else if (age !== null && age > TELEMETRY_FRESHNESS_MS) status = 'STALE';
      else status = telemetry.isOnline ? 'ACTIVE' : 'OFFLINE';

      return {
        id: device.id,
        deviceCode: device.deviceCode,
        serialNumber: device.serialNumber,
        simNumber: device.simNumber,
        status,
        registeredStatus: device.status,
        createdAt: device.createdAt,
        lastSeen: device.lastSeen,
        lastTelemetryAt: telemetry?.timestamp ?? device.lastTelemetryAt,
        playlistVersion: device.playlistVersion,
        rickshaw: device.rickshaw,
        telemetry,
        playbackCountToday: playbackCountByDevice.get(device.id) ?? 0,
      };
    });

    const count = (status: DashboardStatus) => items.filter((item) => item.status === status).length;

    return {
      generatedAt: new Date().toISOString(),
      freshnessWindowSeconds: TELEMETRY_FRESHNESS_MS / 1000,
      summary: {
        total: items.length,
        active: count('ACTIVE'),
        offline: count('OFFLINE'),
        stale: count('STALE'),
        neverReported: count('NEVER_REPORTED'),
        pending: count('PENDING'),
        maintenance: count('MAINTENANCE'),
        decommissioned: count('DECOMMISSIONED'),
      },
      devices: items,
    };
  }

  async getDeviceHistory(deviceId: string) {
    const device = await this.prisma.device.findUnique({
      where: { id: deviceId },
      select: { id: true },
    });
    if (!device) return null;

    const [logs, playbackEvents] = await Promise.all([
      this.prisma.deviceLog.findMany({
        where: { deviceId },
        orderBy: { timestamp: 'desc' },
        take: 100,
      }),
      this.prisma.playbackEvent.findMany({
        where: { deviceId },
        orderBy: { playedAt: 'desc' },
        take: 100,
        select: {
          id: true,
          campaignId: true,
          playlistId: true,
          playlistItemId: true,
          playedAt: true,
          latitude: true,
          longitude: true,
        },
      }),
    ]);

    return { deviceId, telemetry: logs, playbackEvents };
  }
}
