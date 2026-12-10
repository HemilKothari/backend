import { Module } from '@nestjs/common';
import { DevicesService } from './devices.service';
import { DevicesController } from './devices.controller';
import { DeviceMonitoringModule } from '../device-monitoring/device-monitoring.module';

@Module({
  imports: [DeviceMonitoringModule],
  providers: [DevicesService],
  controllers: [DevicesController]
})
export class DevicesModule {}
