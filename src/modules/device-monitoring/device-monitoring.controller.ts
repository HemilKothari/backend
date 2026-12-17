import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Query,
  Param,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Observable } from 'rxjs';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { DeviceMonitoringService } from './device-monitoring.service';

@Controller('device-monitoring')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.OPERATIONS)
export class DeviceMonitoringController {
  constructor(private readonly monitoringService: DeviceMonitoringService) {}

  @Get()
  getDashboard() {
    return this.monitoringService.getDashboard();
  }

  @Get(':deviceId/history')
  async getDeviceHistory(@Param('deviceId') deviceId: string) {
    const history = await this.monitoringService.getDeviceHistory(deviceId);
    if (!history) throw new NotFoundException('Device not found.');
    return history;
  }

  @Get(':deviceId/route')
  async getDeviceRoute(
    @Param('deviceId') deviceId: string,
    @Query('date') date: string,
  ) {
    const route = await this.monitoringService.getDeviceRoute(deviceId, date);

    if (!route) {
      throw new NotFoundException('Device not found.');
    }

    return route;
  }

  @Sse('events')
  @Header('Cache-Control', 'no-cache, no-transform')
  @Header('X-Accel-Buffering', 'no')
  events(): Observable<{ data: Record<string, unknown> }> {
    return this.monitoringService.events();
  }
}
