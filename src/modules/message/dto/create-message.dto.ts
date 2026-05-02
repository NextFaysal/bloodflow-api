import { MessageType } from '@prisma/client';
import {
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateMessageDto {
  @IsString()
  conversationId!: string;

  @IsOptional()
  @IsEnum(MessageType)
  type?: MessageType;

  @IsString()
  @MaxLength(4000)
  content!: string;

  @IsOptional()
  @IsObject()
  attachments?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  replyToId?: string;
}
