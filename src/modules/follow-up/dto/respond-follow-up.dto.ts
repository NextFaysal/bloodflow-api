import { IsNotEmptyObject, IsObject } from 'class-validator';

export class RespondFollowUpDto {
  @IsObject()
  @IsNotEmptyObject()
  answer!: Record<string, unknown>;
}
