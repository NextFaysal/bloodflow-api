import { Controller, Get } from '@nestjs/common';

type HealthResponse = {
  service: string;
  status: 'ok';
  now: string;
};

@Controller('health')
export class HealthController {
  @Get()
  getHealth(): HealthResponse {
    return {
      service: 'bloodflow-api',
      status: 'ok',
      now: new Date().toISOString(),
    };
  }
}

