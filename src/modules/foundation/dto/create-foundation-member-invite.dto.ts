import { IsOptional, IsString, Length } from 'class-validator';

export class CreateFoundationMemberInviteDto {
  @IsOptional()
  @IsString()
  userId?: string;

  @IsOptional()
  @IsString()
  @Length(2, 80)
  userSlug?: string;

  @IsOptional()
  @IsString()
  @Length(2, 500)
  note?: string;
}

