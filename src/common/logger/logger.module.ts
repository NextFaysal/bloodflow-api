import { Global, Module } from '@nestjs/common';
import { AppLoggerService } from './logger.service';
import { HttpLoggerMiddleware } from './http-logger.middleware';
import { AllExceptionsFilter } from './all-exceptions.filter';

@Global()
@Module({
  providers: [AppLoggerService, HttpLoggerMiddleware, AllExceptionsFilter],
  exports: [AppLoggerService],
})
export class LoggerModule {}
