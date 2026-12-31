import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { TripRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { TripRoles } from '../../common/decorators/trip-roles.decorator.js';
import { TripRolesGuard } from '../../common/guards/trip-roles.guard.js';
import { CreateTripDto } from './dto/create-trip.dto.js';
import { ListTripsQueryDto } from './dto/list-trips-query.dto.js';
import { UpdateTripDto } from './dto/update-trip.dto.js';
import { TripsService } from './trips.service.js';

@ApiTags('Trips')
@ApiBearerAuth()
@Controller('trips')
export class TripsController {
  constructor(private readonly tripsService: TripsService) {}

  @Get()
  list(
    @CurrentUser('id') userId: string,
    @Query() query: ListTripsQueryDto,
  ) {
    return this.tripsService.listForUser(userId, query);
  }

  @Post()
  create(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateTripDto,
  ) {
    return this.tripsService.create(userId, dto);
  }

  @Get(':tripId')
  @UseGuards(TripRolesGuard)
  @TripRoles(TripRole.OWNER, TripRole.EDITOR, TripRole.MEMBER)
  findOne(
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.tripsService.findById(tripId, userId);
  }

  @Patch(':tripId')
  @UseGuards(TripRolesGuard)
  @TripRoles(TripRole.OWNER)
  update(
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateTripDto,
  ) {
    return this.tripsService.update(tripId, userId, dto);
  }

  @Delete(':tripId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(TripRolesGuard)
  @TripRoles(TripRole.OWNER)
  async remove(@Param('tripId', ParseUUIDPipe) tripId: string): Promise<void> {
    await this.tripsService.remove(tripId);
  }
}
