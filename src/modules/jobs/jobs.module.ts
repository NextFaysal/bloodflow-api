import { Module } from '@nestjs/common';
import { AiUrgencyModule } from '../ai-urgency/ai-urgency.module';
import { AlertModule } from '../alert/alert.module';
import { JobsService } from './jobs.service';

@Module({
  imports: [AiUrgencyModule, AlertModule],
  providers: [JobsService],
  exports: [JobsService],
})
export class JobsModule {}
