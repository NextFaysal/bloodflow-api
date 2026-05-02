import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ScanQrDto {
  @IsString()
  @MaxLength(100)
  qrCode!: string;

  @IsOptional()
  @IsString()
  requestId?: string;
}
