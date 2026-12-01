
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateTelemetryDto {

  @IsOptional()
  @IsNumber()
  latitude?: number | null;

  @IsOptional()
  @IsNumber()
  longitude?: number | null;

  @IsOptional()
  @IsString()
  playlistVersion?: string | null;

  @IsOptional()
  @IsString()
  playlistId?: string | null;

  @IsOptional()
  @IsString()
  campaignId?: string | null;

  @IsOptional()
  @IsString()
  currentlyPlaying?: string | null;

  @IsOptional()
  @IsInt()
  batteryLevel?: number | null;

  @IsOptional()
  @IsBoolean()
  isCharging?: boolean | null;

  @IsOptional()
  @IsNumber()
  batteryTemperature?: number | null;

  @IsOptional()
  @IsNumber()
  networkStrength?: number | null;

  @IsBoolean()
  isOnline!: boolean;

  @IsString()
  timestamp!: string;
}
