import { Controller } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

@ApiTags('Places')
@Controller('trips/:tripId/places')
export class PlacesController {}
