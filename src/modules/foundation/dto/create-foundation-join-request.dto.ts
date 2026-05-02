import { IsOptional, IsString, Length } from 'class-validator';

export class CreateFoundationJoinRequestDto {
  @IsOptional()
  @IsString()
  @Length(2, 500)
  note?: string;
}

