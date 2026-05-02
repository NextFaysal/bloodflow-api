import { IsOptional, IsString } from 'class-validator';

export class AssignFlagDto {
  @IsOptional()
  @IsString()
  assigneeId?: string;
}
