import { Injectable, LoggerService as NestLoggerService, LogLevel } from '@nestjs/common';

export interface LogContext {
  module?: string;
  method?: string;
  path?: string;
  userId?: string;
  requestId?: string;
  [key: string]: unknown;
}

interface StructuredLog {
  timestamp: string;
  level: string;
  message: string;
  context?: string;
  [key: string]: unknown;
}

@Injectable()
export class AppLoggerService implements NestLoggerService {
  private readonly minLevel: number;
  private readonly isProduction: boolean;
  private readonly levels: Record<string, number> = {
    verbose: 0,
    debug: 1,
    log: 2,
    warn: 3,
    error: 4,
  };

  constructor() {
    this.isProduction = process.env.NODE_ENV === 'production';
    const envLevel = process.env.LOG_LEVEL?.toLowerCase() ?? (this.isProduction ? 'log' : 'debug');
    this.minLevel = this.levels[envLevel] ?? this.levels.log;
  }

  verbose(message: string, context?: string, extra?: Record<string, unknown>): void {
    this.write('verbose', message, context, extra);
  }

  debug(message: string, context?: string, extra?: Record<string, unknown>): void {
    this.write('debug', message, context, extra);
  }

  log(message: string, context?: string, extra?: Record<string, unknown>): void {
    this.write('log', message, context, extra);
  }

  warn(message: string, context?: string, extra?: Record<string, unknown>): void {
    this.write('warn', message, context, extra);
  }

  error(message: string, trace?: string, context?: string, extra?: Record<string, unknown>): void {
    this.write('error', message, context, { ...extra, trace });
  }

  private write(level: string, message: string, context?: string, extra?: Record<string, unknown>): void {
    if ((this.levels[level] ?? 0) < this.minLevel) return;

    const entry: StructuredLog = {
      timestamp: new Date().toISOString(),
      level: level.toUpperCase(),
      message,
      ...(context && { context }),
      ...extra,
    };

    const output = this.isProduction
      ? JSON.stringify(entry)
      : this.formatPretty(entry);

    switch (level) {
      case 'error':
        process.stderr.write(output + '\n');
        break;
      default:
        process.stdout.write(output + '\n');
        break;
    }
  }

  private formatPretty(entry: StructuredLog): string {
    const ts = entry.timestamp.replace('T', ' ').replace('Z', '');
    const level = entry.level.padEnd(5);
    const ctx = entry.context ? ` [${entry.context}]` : '';
    const { timestamp, level: _l, message, context: _c, ...rest } = entry;
    const extra = Object.keys(rest).length ? ' ' + JSON.stringify(rest) : '';
    return `${ts} ${level}${ctx} ${message}${extra}`;
  }
}
