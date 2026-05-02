import { IsEnum, IsString } from 'class-validator';
import { PostReactionType } from '@prisma/client';

export class ReactPostDto {
  @IsString()
  postId!: string;

  @IsEnum(PostReactionType)
  type!: PostReactionType;
}
