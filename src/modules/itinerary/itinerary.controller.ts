import { Controller } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

@ApiTags('Itinerary')
@Controller('trips/:tripId/itinerary')
export class ItineraryController {}
