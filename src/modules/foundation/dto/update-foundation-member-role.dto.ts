import { FoundationRole } from '@prisma/client';
import { IsEnum } from 'class-validator';

export class UpdateFoundationMemberRoleDto {
  @IsEnum(FoundationRole)
  role!: FoundationRole;
}

