import { Module } from '@nestjs/common';
import { PrismaModule } from 'src/prisma/prisma.module';
import { DeviceLiveController } from './device-live.controller';
import { DeviceLiveService } from './device-live.service';

@Module({
  imports: [PrismaModule],
  providers: [DeviceLiveService],
  controllers: [DeviceLiveController],
  exports: [DeviceLiveService],
})
export class DeviceLiveModule {}
