import { IsBoolean, IsOptional, IsString, IsUrl } from 'class-validator';

export class UpdateAdminSettingsDto {
  @IsOptional()
  @IsString()
  @IsUrl({
    require_protocol: true,
    protocols: ['http', 'https'],
  })
  appBaseUrlOverride?: string;

  @IsOptional()
  @IsBoolean()
  clearAppBaseUrlOverride?: boolean;
}
