import { GroupJoinPolicy, GroupVisibility } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const GROUP_SLUG_REGEX = /^[a-z0-9-]+$/;

export class UpdateGroupDto {
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(60)
  @Matches(GROUP_SLUG_REGEX, {
    message:
      'slug can contain only lowercase letters, numbers, and hyphens.',
  })
  slug?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string;

  @IsOptional()
  @IsEnum(GroupVisibility)
  visibility?: GroupVisibility;

  @IsOptional()
  @IsEnum(GroupJoinPolicy)
  joinPolicy?: GroupJoinPolicy;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
