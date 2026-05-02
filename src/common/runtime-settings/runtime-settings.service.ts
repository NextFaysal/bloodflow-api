import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { dirname, join } from 'path';

export type RuntimeSettingsSnapshot = {
  appBaseUrlOverride: string | null;
  updatedAt: string | null;
};

const DEFAULT_SETTINGS: RuntimeSettingsSnapshot = {
  appBaseUrlOverride: null,
  updatedAt: null,
};

@Injectable()
export class RuntimeSettingsService {
  private readonly logger = new Logger(RuntimeSettingsService.name);

  private readonly filePath = join(process.cwd(), 'runtime', 'admin-settings.json');
  private cache: RuntimeSettingsSnapshot | null = null;

  async getSettings(): Promise<RuntimeSettingsSnapshot> {
    if (this.cache) {
      return this.cache;
    }

    const loaded = await this.loadFromDisk();
    this.cache = loaded;
    return loaded;
  }

  async updateSettings(input: {
    appBaseUrlOverride?: string | null;
  }): Promise<RuntimeSettingsSnapshot> {
    const current = await this.getSettings();

    let nextOverride = current.appBaseUrlOverride;
    if (Object.prototype.hasOwnProperty.call(input, 'appBaseUrlOverride')) {
      nextOverride = this.normalizeUrl(input.appBaseUrlOverride ?? null);
    }

    const next: RuntimeSettingsSnapshot = {
      appBaseUrlOverride: nextOverride,
      updatedAt: new Date().toISOString(),
    };

    await this.persist(next);
    this.cache = next;
    return next;
  }

  private async loadFromDisk(): Promise<RuntimeSettingsSnapshot> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<RuntimeSettingsSnapshot>;
      return {
        appBaseUrlOverride: this.normalizeUrl(parsed.appBaseUrlOverride ?? null),
        updatedAt:
          typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim().length > 0
            ? parsed.updatedAt
            : null,
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  private async persist(settings: RuntimeSettingsSnapshot): Promise<void> {
    try {
      await mkdir(dirname(this.filePath), { recursive: true });
      await writeFile(this.filePath, JSON.stringify(settings, null, 2), 'utf8');
    } catch (error) {
      this.logger.error(
        `Failed to persist runtime settings: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw error;
    }
  }

  private normalizeUrl(value: string | null): string | null {
    if (!value) {
      return null;
    }

    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }

    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }

      return parsed.toString().replace(/\/$/, '');
    } catch {
      return null;
    }
  }
}
