import { BloodGroup, UserRole } from '@prisma/client';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateInventoryDto } from './dto/create-inventory.dto';
import { UpdateInventoryDto } from './dto/update-inventory.dto';
import { InventoryService } from './inventory.service';

@Controller('inventory')
@UseGuards(JwtAuthGuard, RolesGuard)
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Post()
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
  )
  create(
    @CurrentUser() currentUser: AuthUser,
    @Body() dto: CreateInventoryDto,
  ) {
    return this.inventoryService.create(dto, currentUser);
  }

  @Get()
  list(
    @CurrentUser() currentUser: AuthUser,
    @Query('branchId') branchId?: string,
    @Query('bloodGroup') bloodGroup?: string,
  ) {
    if (!bloodGroup) {
      return this.inventoryService.list(currentUser, branchId);
    }

    if (!(Object.values(BloodGroup) as string[]).includes(bloodGroup)) {
      throw new BadRequestException('Invalid bloodGroup query value.');
    }

    return this.inventoryService.list(
      currentUser,
      branchId,
      bloodGroup as BloodGroup,
    );
  }

  @Get(':id')
  findById(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
  ) {
    return this.inventoryService.findById(id, currentUser);
  }

  @Patch(':id')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
  )
  update(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateInventoryDto,
  ) {
    return this.inventoryService.update(id, dto, currentUser);
  }

  @Delete(':id')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
  )
  remove(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
  ) {
    return this.inventoryService.remove(id, currentUser);
  }
}
