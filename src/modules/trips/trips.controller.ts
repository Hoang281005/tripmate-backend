import { Controller } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

@ApiTags('Trips')
@Controller('trips')
export class TripsController {}
