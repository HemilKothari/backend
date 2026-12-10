import { Controller, Get, MessageEvent, Sse, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Observable, interval, map, merge } from 'rxjs';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { DeviceLiveService } from './device-live.service';

const KEEPALIVE_MS = 20_000;

@Controller('device-live')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.OPERATIONS)
export class DeviceLiveController {
  constructor(private readonly live: DeviceLiveService) {}

  @Get('snapshot')
  async snapshot() {
    return {
      serverTime: new Date().toISOString(),
      devices: await this.live.getSnapshot(),
    };
  }

  /**
   * Server-Sent Events. Clients must send the JWT in the Authorization
   * header, so use fetch() streaming rather than the native EventSource.
   */
  @Sse('stream')
  stream(): Observable<MessageEvent> {
    const updates = this.live.stream$.pipe(
      map((event): MessageEvent => ({ type: event.type, data: event })),
    );

    // Keeps proxies from closing idle connections.
    const keepalive = interval(KEEPALIVE_MS).pipe(
      map((): MessageEvent => ({ type: 'ping', data: { t: Date.now() } })),
    );

    return merge(updates, keepalive);
  }
}
