import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { DeviceMonitoringController } from './device-monitoring.controller';
import { DeviceMonitoringService } from './device-monitoring.service';

@Module({
  imports: [PrismaModule],
  controllers: [DeviceMonitoringController],
  providers: [DeviceMonitoringService],
  exports: [DeviceMonitoringService],
})
export class DeviceMonitoringModule {}
