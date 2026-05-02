import {
  Catch,
  ExceptionFilter,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from "@nestjs/common"
import { Request, Response } from "express"
import { AppLoggerService } from "./logger.service"

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: AppLoggerService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp()
    const response = ctx.getResponse<Response>()
    const request = ctx.getRequest<Request>()

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR

    const message =
      exception instanceof HttpException
        ? exception.message
        : "Internal server error"

    const stack = exception instanceof Error ? exception.stack : undefined

    this.logger.error(
      `Exception: ${request.method} ${request.originalUrl} ${status} - ${message}`,
      stack,
      "ExceptionFilter",
      {
        method: request.method,
        path: request.originalUrl,
        statusCode: status,
        ip: request.ip,
        userAgent: request.get("user-agent"),
        body: this.sanitizeBody(request.body),
      },
    )

    response.status(status).json({
      statusCode: status,
      message,
      timestamp: new Date().toISOString(),
      path: request.originalUrl,
    })
  }

  private sanitizeBody(body: unknown): unknown {
    if (!body || typeof body !== "object") return body
    const sanitized = { ...(body as Record<string, unknown>) }
    const sensitiveKeys = [
      "password",
      "token",
      "secret",
      "authorization",
      "cookie",
    ]
    for (const key of Object.keys(sanitized)) {
      if (sensitiveKeys.some((sk) => key.toLowerCase().includes(sk))) {
        sanitized[key] = "[REDACTED]"
      }
    }
    return sanitized
  }
}
