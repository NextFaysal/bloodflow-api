import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { StockLogController } from './stock-log.controller';
import { StockLogService } from './stock-log.service';

@Module({
  imports: [PrismaModule],
  controllers: [StockLogController],
  providers: [StockLogService],
  exports: [StockLogService],
})
export class StockLogModule {}
