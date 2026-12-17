import { BadRequestException, Injectable } from '@nestjs/common';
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
  location: {
    timestamp: Date;
    latitude: number;
    longitude: number;
    address: string | null;
  } | null;
  playbackCountToday: number;
}

@Injectable()
export class DeviceMonitoringService {
  private readonly updates = new Subject<{ data: Record<string, unknown> }>();

  private readonly geocodeCache = new Map<
    string,
    { address: string | null; expiresAt: number }
  >();

  private geocodeQueue: Promise<void> = Promise.resolve();
  private lastGeocodeAt = 0;

  private async reverseGeocode(
    latitude: number,
    longitude: number,
  ): Promise<string | null> {
    // Round coordinates to approximately 100-metre precision.
    const cacheKey = `${latitude.toFixed(3)},${longitude.toFixed(3)}`;

    const cached = this.geocodeCache.get(cacheKey);

    if (cached && cached.expiresAt > Date.now()) {
      return cached.address;
    }

    const request = this.geocodeQueue.then(async () => {
      const existing = this.geocodeCache.get(cacheKey);

      if (existing && existing.expiresAt > Date.now()) {
        return existing.address;
      }

      // Respect the public Nominatim service's one-request-per-second policy.
      const wait = Math.max(0, 1100 - (Date.now() - this.lastGeocodeAt));

      if (wait > 0) {
        await new Promise((resolve) => setTimeout(resolve, wait));
      }

      this.lastGeocodeAt = Date.now();

      try {
        const url = new URL('https://nominatim.openstreetmap.org/reverse');

        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('lat', String(latitude));
        url.searchParams.set('lon', String(longitude));
        url.searchParams.set('zoom', '16');

        const response = await fetch(url, {
          headers: {
            'User-Agent': 'AdOnTheGo/1.0',
          },
          signal: AbortSignal.timeout(5000),
        });

        if (!response.ok) {
          throw new Error(`Geocoding failed: ${response.status}`);
        }

        const result = (await response.json()) as {
          display_name?: string;
        };

        const address = result.display_name ?? null;

        this.geocodeCache.set(cacheKey, {
          address,
          expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
        });

        return address;
      } catch (error) {
        console.error('[DeviceMonitoring] Reverse geocoding failed:', error);
        return null;
      }
    });

    this.geocodeQueue = request.then(
      () => undefined,
      () => undefined,
    );

    return request;
  }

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
      where: {
        deviceCode: { not: null },
        status: { not: DeviceStatus.PENDING },
      },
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

    // Get the latest record containing valid GPS coordinates for each device.
    const gpsLogs = await this.prisma.deviceLog.findMany({
      where: {
        deviceId: {
          in: devices.map((device) => device.id),
        },
        latitude: { not: null },
        longitude: { not: null },
      },
      orderBy: {
        timestamp: 'desc',
      },
      distinct: ['deviceId'],
      select: {
        deviceId: true,
        timestamp: true,
        latitude: true,
        longitude: true,
      },
    });

    const gpsByDevice = new Map(gpsLogs.map((log) => [log.deviceId, log]));

    const playbackCounts = await this.prisma.playbackEvent.groupBy({
      by: ['deviceId'],
      where: { playedAt: { gte: today } },
      _count: { _all: true },
    });
    const playbackCountByDevice = new Map(
      playbackCounts.map((item) => [item.deviceId, item._count._all]),
    );

    const items: DeviceDashboardItem[] = await Promise.all(
      devices.map(async (device) => {
        const telemetry = device.logs[0] ?? null;
        const age = telemetry ? now - telemetry.timestamp.getTime() : null;
        let status: DashboardStatus;

        if (device.status === DeviceStatus.PENDING) status = 'PENDING';
        else if (device.status === DeviceStatus.MAINTENANCE)
          status = 'MAINTENANCE';
        else if (device.status === DeviceStatus.DECOMMISSIONED)
          status = 'DECOMMISSIONED';
        else if (!telemetry) status = 'NEVER_REPORTED';
        else if (age !== null && age > TELEMETRY_FRESHNESS_MS) status = 'STALE';
        else status = telemetry.isOnline ? 'ACTIVE' : 'OFFLINE';

        const gps = gpsByDevice.get(device.id);

        const latitude = gps?.latitude != null ? Number(gps.latitude) : null;

        const longitude = gps?.longitude != null ? Number(gps.longitude) : null;

        const address =
          latitude !== null && longitude !== null
            ? await this.reverseGeocode(latitude, longitude)
            : null;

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
          location:
            gps && latitude !== null && longitude !== null
              ? {
                  timestamp: gps.timestamp,
                  latitude,
                  longitude,
                  address,
                }
              : null,
        };
      }),
    );

    const count = (status: DashboardStatus) =>
      items.filter((item) => item.status === status).length;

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

  async getDeviceRoute(deviceId: string, date: string) {
    const device = await this.prisma.device.findUnique({
      where: { id: deviceId },
      select: { id: true },
    });

    if (!device) return null;

    // Require a valid calendar date in YYYY-MM-DD format.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
      throw new BadRequestException(
        'A valid date in YYYY-MM-DD format is required.',
      );
    }

    const [year, month, day] = date.split('-').map(Number);

    const checkDate = new Date(Date.UTC(year, month - 1, day));

    if (
      checkDate.getUTCFullYear() !== year ||
      checkDate.getUTCMonth() !== month - 1 ||
      checkDate.getUTCDate() !== day
    ) {
      throw new BadRequestException('Invalid calendar date.');
    }

    // Convert IST midnight to UTC.
    const IST_OFFSET_MINUTES = 330;

    const startTime = new Date(
      Date.UTC(year, month - 1, day) - IST_OFFSET_MINUTES * 60 * 1000,
    );

    const endTime = new Date(startTime.getTime() + 24 * 60 * 60 * 1000);

    const logs = await this.prisma.deviceLog.findMany({
      where: {
        deviceId,
        timestamp: {
          gte: startTime,
          lt: endTime,
        },
        latitude: { not: null },
        longitude: { not: null },
      },
      orderBy: {
        timestamp: 'asc',
      },
      select: {
        latitude: true,
        longitude: true,
        timestamp: true,
      },
    });

    const points = logs
      .map((log) => ({
        latitude: Number(log.latitude),
        longitude: Number(log.longitude),
        timestamp: log.timestamp.toISOString(),
      }))
      .filter(
        (point) =>
          Number.isFinite(point.latitude) &&
          Number.isFinite(point.longitude) &&
          Math.abs(point.latitude) <= 90 &&
          Math.abs(point.longitude) <= 180,
      );

    return {
      deviceId,
      date,
      timezone: 'Asia/Kolkata',
      totalPoints: points.length,
      points,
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
