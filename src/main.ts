import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { AppModule } from './app.module';
import { AppLoggerService } from './common/logger/logger.service';
import { AllExceptionsFilter } from './common/logger/all-exceptions.filter';
import { HttpLoggerMiddleware } from './common/logger/http-logger.middleware';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });

  // ── Custom logger ──────────────────────────────────────────────
  const logger = app.get(AppLoggerService);
  app.useLogger(logger);

  // ── Global exception filter (structured error logs) ────────────
  app.useGlobalFilters(new AllExceptionsFilter(logger));

  // ── HTTP request/response logging middleware ───────────────────
  app.use(new HttpLoggerMiddleware(logger).use.bind(new HttpLoggerMiddleware(logger)));

  // ── Environment ────────────────────────────────────────────────
  const corsOrigin = process.env.CORS_ORIGIN;
  const uploadsDir = join(process.cwd(), 'uploads');

  if (!existsSync(uploadsDir)) {
    mkdirSync(uploadsDir, { recursive: true });
  }

  app.enableCors({
    origin: corsOrigin
      ? corsOrigin.split(',').map((origin) => origin.trim())
      : true,
    credentials: true,
  });

  app.setGlobalPrefix('api/v1');
  app.useStaticAssets(uploadsDir, {
    prefix: '/uploads/',
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // ── Swagger ────────────────────────────────────────────────────
  const swaggerConfig = new DocumentBuilder()
    .setTitle('BloodFlow API')
    .setDescription('Emergency blood donation and foundation management backend.')
    .setVersion('0.1.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'access-token',
    )
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  // ── Start server ───────────────────────────────────────────────
  const port = Number(process.env.PORT ?? 4001);
  await app.listen(port, '0.0.0.0');

  logger.log(`🩸 BloodFlow API started on http://0.0.0.0:${port}`, 'Bootstrap', {
    port,
    nodeEnv: process.env.NODE_ENV ?? 'development',
    prefix: 'api/v1',
    swagger: `http://0.0.0.0:${port}/api/docs`,
    corsOrigins: corsOrigin ?? '*',
  });

  // ── Graceful shutdown ──────────────────────────────────────────
  const shutdown = async (signal: string) => {
    logger.warn(`Received ${signal}, shutting down gracefully…`, 'Bootstrap');
    await app.close();
    logger.log('Application shut down complete', 'Bootstrap');
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

void bootstrap();
