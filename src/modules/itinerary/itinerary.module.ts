import { Module } from '@nestjs/common';
import { ItineraryController } from './itinerary.controller.js';
import { ItineraryService } from './itinerary.service.js';

@Module({
  controllers: [ItineraryController],
  providers: [ItineraryService],
  exports: [ItineraryService],
})
export class ItineraryModule {}
