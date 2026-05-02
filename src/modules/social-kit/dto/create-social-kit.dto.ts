import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateSocialKitDto {
  @IsOptional()
  @IsString()
  requestId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  caption?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  hashtags?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  graphicUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  storyUrl?: string;
}
