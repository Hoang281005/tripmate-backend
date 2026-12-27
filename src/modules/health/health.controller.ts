import { Controller, Get } from '@nestjs/common';

export interface HealthCheckResponse {
  status: 'ok';
  service: 'tripmate-backend';
  timestamp: string;
}

@Controller('health')
export class HealthController {
  @Get()
  getHealth(): HealthCheckResponse {
    return {
      status: 'ok',
      service: 'tripmate-backend',
      timestamp: new Date().toISOString(),
    };
  }
}
