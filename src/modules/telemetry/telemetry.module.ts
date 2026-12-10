import { Module } from '@nestjs/common';
import { TelemetryService } from './telemetry.service';
import { TelemetryController } from './telemetry.controller';
import { DriverActivityModule } from '../driver-activity/driver-activity.module';
import { DeviceLiveModule } from '../device-live/device-live.module';
import { PrismaModule } from 'src/prisma/prisma.module';

@Module({
  imports: [PrismaModule, DriverActivityModule, DeviceLiveModule],
  providers: [TelemetryService],
  controllers: [TelemetryController]
})
export class TelemetryModule {}
