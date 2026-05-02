import { TeamType } from '@prisma/client';
import {
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const TEAM_SLUG_REGEX = /^[a-z0-9-]+$/;

export class CreateTeamDto {
  @IsString()
  @MinLength(3)
  @MaxLength(60)
  @Matches(TEAM_SLUG_REGEX, {
    message:
      'slug can contain only lowercase letters, numbers, and hyphens.',
  })
  slug!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsEnum(TeamType)
  type!: TeamType;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  division?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  district?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  thana?: string;
}

