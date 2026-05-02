import { FoundationMemberInviteStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, Length } from 'class-validator';

export class RespondFoundationMemberInviteDto {
  @IsEnum(FoundationMemberInviteStatus)
  status!: FoundationMemberInviteStatus;

  @IsOptional()
  @IsString()
  @Length(2, 500)
  note?: string;
}

