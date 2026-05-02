import { FoundationJoinRequestStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, Length } from 'class-validator';

export class ReviewFoundationJoinRequestDto {
  @IsEnum(FoundationJoinRequestStatus)
  status!: FoundationJoinRequestStatus;

  @IsOptional()
  @IsString()
  @Length(2, 500)
  note?: string;
}

