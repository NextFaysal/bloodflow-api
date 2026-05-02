import { Controller, Get, Param, Query } from '@nestjs/common';
import { FoundationService } from './foundation.service';

function parsePositiveInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

@Controller('public/foundations')
export class FoundationPublicController {
  constructor(private readonly foundationService: FoundationService) {}

  @Get()
  listPublic(
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('q') q?: string,
    @Query('division') division?: string,
    @Query('district') district?: string,
    @Query('thana') thana?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
  ) {
    return this.foundationService.listPublic(
      parsePositiveInteger(page, 1),
      Math.min(parsePositiveInteger(limit, 20), 100),
      {
        q,
        division,
        district,
        thana,
        fromDate,
        toDate,
      },
    );
  }

  @Get(':slug')
  findPublicBySlug(@Param('slug') slug: string) {
    return this.foundationService.getPublicProfileBySlug(slug);
  }
}


