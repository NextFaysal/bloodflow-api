import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class SocialCommentDto {
  @IsString()
  postId!: string;

  @IsOptional()
  @IsString()
  parentId?: string;

  @IsString()
  @MinLength(2)
  @MaxLength(500)
  content!: string;
}
