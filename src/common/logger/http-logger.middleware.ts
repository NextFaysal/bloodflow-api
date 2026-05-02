import { Injectable, NestMiddleware } from "@nestjs/common"
import { Request, Response, NextFunction } from "express"
import { AppLoggerService } from "./logger.service"

@Injectable()
export class HttpLoggerMiddleware implements NestMiddleware {
  constructor(private readonly logger: AppLoggerService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const start = Date.now()
    const { method, originalUrl } = req
    const ip = req.ip ?? "unknown"
    const userAgent = req.get("user-agent") ?? "unknown"
    const requestId = req.headers["x-request-id"] as string | undefined

    // Log incoming request
    this.logger.log(`→ ${method} ${originalUrl}`, "HTTP", {
      method,
      path: originalUrl,
      ip,
      userAgent,
      requestId: requestId ?? "-",
    })

    // Log response when finished
    res.on("finish", () => {
      const duration = Date.now() - start
      const { statusCode } = res
      const contentLength = res.get("content-length") ?? "0"
      const extra: Record<string, unknown> = {
        method,
        path: originalUrl,
        statusCode,
        duration,
        contentLength,
        ip,
        requestId: requestId ?? "-",
      }

      if (statusCode >= 500) {
        this.logger.error(
          `← ${method} ${originalUrl} ${statusCode} ${duration}ms`,
          undefined,
          "HTTP",
          extra,
        )
      } else if (statusCode >= 400) {
        this.logger.warn(
          `← ${method} ${originalUrl} ${statusCode} ${duration}ms`,
          "HTTP",
          extra,
        )
      } else {
        this.logger.log(
          `← ${method} ${originalUrl} ${statusCode} ${duration}ms`,
          "HTTP",
          extra,
        )
      }
    })

    next()
  }
}
