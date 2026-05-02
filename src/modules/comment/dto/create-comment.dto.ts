import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateCommentDto {
  @IsString()
  postId!: string;

  @IsOptional()
  @IsString()
  parentId?: string;

  @IsString()
  @MaxLength(2000)
  content!: string;
}
