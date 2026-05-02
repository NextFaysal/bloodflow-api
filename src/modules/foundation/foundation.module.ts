import { Module } from '@nestjs/common';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FoundationController } from './foundation.controller';
import { FoundationPublicController } from './foundation.public.controller';
import { FoundationService } from './foundation.service';

@Module({
  controllers: [FoundationController, FoundationPublicController],
  providers: [FoundationService, RolesGuard],
})
export class FoundationModule {}
