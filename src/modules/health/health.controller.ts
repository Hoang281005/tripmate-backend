import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator.js';

export interface HealthCheckResponse {
  status: 'ok';
  service: 'tripmate-backend';
  timestamp: string;
}

@ApiTags('Health')
@Public()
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
