import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TripRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { CreateTripDto } from './dto/create-trip.dto.js';
import { ListTripsQueryDto } from './dto/list-trips-query.dto.js';
import { UpdateTripDto } from './dto/update-trip.dto.js';
import {
  enumerateDates,
  formatDateOnly,
  parseDateOnly,
} from './utils/trip-dates.util.js';

export interface TripResponse {
  id: string;
  title: string;
  description: string | null;
  destination: string;
  coverImageUrl: string | null;
  startDate: string;
  endDate: string;
  budgetAmount: string | null;
  currency: string;
  isPublic: boolean;
  createdById: string;
  myRole: TripRole;
  memberCount: number;
  dayCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface AffectedDayWarning {
  dayId: string;
  dayNumber: number;
  date: string;
  title: string | null;
  activityCount: number;
}

@Injectable()
export class TripsService {
  constructor(private readonly prisma: PrismaService) {}

  async listForUser(userId: string, query: ListTripsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.TripWhereInput = {
      members: { some: { userId } },
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { destination: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [trips, total] = await Promise.all([
      this.prisma.trip.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          members: {
            where: { userId },
            select: { role: true },
          },
          _count: {
            select: {
              members: true,
              itineraryDays: true,
            },
          },
        },
      }),
      this.prisma.trip.count({ where }),
    ]);

    return {
      data: trips.map((trip) =>
        this.toResponse(trip, trip.members[0]?.role ?? TripRole.MEMBER),
      ),
      meta: { page, limit, total },
    };
  }

  async create(userId: string, dto: CreateTripDto): Promise<TripResponse> {
    const startDate = parseDateOnly(dto.startDate);
    const endDate = parseDateOnly(dto.endDate);
    const dates = enumerateDates(startDate, endDate);
    const currency = dto.currency ?? 'VND';

    const trip = await this.prisma.$transaction(async (tx) => {
      const created = await tx.trip.create({
        data: {
          title: dto.title,
          destination: dto.destination,
          description: dto.description ?? null,
          coverImageUrl: dto.coverImageUrl ?? null,
          startDate,
          endDate,
          budgetAmount:
            dto.budgetAmount !== undefined && dto.budgetAmount !== null
              ? dto.budgetAmount
              : null,
          currency,
          createdById: userId,
        },
      });

      await tx.tripMember.create({
        data: {
          tripId: created.id,
          userId,
          role: TripRole.OWNER,
        },
      });

      await tx.itineraryDay.createMany({
        data: dates.map((date, idx) => ({
          tripId: created.id,
          dayNumber: idx + 1,
          date,
          title: `Ngày ${idx + 1}`,
        })),
      });

      return created;
    });

    return this.toResponse(
      {
        ...trip,
        _count: { members: 1, itineraryDays: dates.length },
      },
      TripRole.OWNER,
    );
  }

  async findById(tripId: string, userId: string): Promise<TripResponse> {
    const trip = await this.prisma.trip.findUnique({
      where: { id: tripId },
      include: {
        members: {
          where: { userId },
          select: { role: true },
        },
        _count: {
          select: {
            members: true,
            itineraryDays: true,
          },
        },
      },
    });
    if (!trip) {
      throw new NotFoundException('Trip not found');
    }
    return this.toResponse(trip, trip.members[0]?.role ?? TripRole.MEMBER);
  }

  async update(
    tripId: string,
    userId: string,
    dto: UpdateTripDto,
  ): Promise<TripResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.trip.findUnique({
        where: { id: tripId },
        include: {
          members: {
            where: { userId },
            select: { role: true },
          },
          _count: {
            select: {
              members: true,
              itineraryDays: true,
            },
          },
        },
      });
      if (!existing) {
        throw new NotFoundException('Trip not found');
      }

      const nextStart = dto.startDate
        ? parseDateOnly(dto.startDate)
        : existing.startDate;
      const nextEnd = dto.endDate
        ? parseDateOnly(dto.endDate)
        : existing.endDate;
      const datesChanged =
        formatDateOnly(nextStart) !== formatDateOnly(existing.startDate) ||
        formatDateOnly(nextEnd) !== formatDateOnly(existing.endDate);

      // Validates end >= start and max duration even if only one date changed.
      const nextDates = enumerateDates(nextStart, nextEnd);
      const nextDateSet = new Set(nextDates.map(formatDateOnly));

      let daysToDelete: string[] = [];
      const daysToCreate: Array<{
        tripId: string;
        dayNumber: number;
        date: Date;
        title: string;
      }> = [];
      const daysToRenumber: Array<{ id: string; dayNumber: number }> = [];

      if (datesChanged) {
        const existingDays = await tx.itineraryDay.findMany({
          where: { tripId },
          orderBy: { dayNumber: 'asc' },
          include: {
            _count: { select: { activities: true } },
          },
        });

        const droppedDays = existingDays.filter(
          (day) => !nextDateSet.has(formatDateOnly(day.date)),
        );
        const affectedDays: AffectedDayWarning[] = droppedDays
          .filter((day) => day._count.activities > 0)
          .map((day) => ({
            dayId: day.id,
            dayNumber: day.dayNumber,
            date: formatDateOnly(day.date),
            title: day.title,
            activityCount: day._count.activities,
          }));

        if (affectedDays.length > 0 && dto.confirmShrinkDates !== true) {
          const totalAffectedActivities = affectedDays.reduce(
            (sum, day) => sum + day.activityCount,
            0,
          );
          throw new ConflictException({
            message:
              'Changing dates will remove itinerary days that already have activities. Please confirm to continue.',
            error: 'Conflict',
            requiresConfirmation: true,
            affectedDays,
            totalAffectedActivities,
          });
        }

        daysToDelete = droppedDays.map((day) => day.id);

        const keptByDate = new Map(
          existingDays
            .filter((day) => nextDateSet.has(formatDateOnly(day.date)))
            .map((day) => [formatDateOnly(day.date), day]),
        );

        nextDates.forEach((date, index) => {
          const key = formatDateOnly(date);
          const dayNumber = index + 1;
          const kept = keptByDate.get(key);
          if (kept) {
            if (kept.dayNumber !== dayNumber) {
              daysToRenumber.push({ id: kept.id, dayNumber });
            }
          } else {
            daysToCreate.push({
              tripId,
              dayNumber,
              date,
              title: `Ngày ${dayNumber}`,
            });
          }
        });
      }

      if (daysToDelete.length > 0) {
        await tx.itineraryDay.deleteMany({
          where: { id: { in: daysToDelete } },
        });
      }

      // Shift kept days through negative dayNumbers to avoid unique (tripId, dayNumber) collisions.
      if (daysToRenumber.length > 0) {
        for (const item of daysToRenumber) {
          await tx.itineraryDay.update({
            where: { id: item.id },
            data: { dayNumber: -item.dayNumber },
          });
        }
        for (const item of daysToRenumber) {
          await tx.itineraryDay.update({
            where: { id: item.id },
            data: { dayNumber: item.dayNumber },
          });
        }
      }

      if (daysToCreate.length > 0) {
        await tx.itineraryDay.createMany({
          data: daysToCreate,
        });
      }

      return tx.trip.update({
        where: { id: tripId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.destination !== undefined
            ? { destination: dto.destination }
            : {}),
          ...(dto.description !== undefined
            ? { description: dto.description }
            : {}),
          ...(dto.coverImageUrl !== undefined
            ? { coverImageUrl: dto.coverImageUrl }
            : {}),
          ...(dto.startDate !== undefined ? { startDate: nextStart } : {}),
          ...(dto.endDate !== undefined ? { endDate: nextEnd } : {}),
          ...(dto.budgetAmount !== undefined
            ? { budgetAmount: dto.budgetAmount }
            : {}),
          ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
        },
        include: {
          members: {
            where: { userId },
            select: { role: true },
          },
          _count: {
            select: {
              members: true,
              itineraryDays: true,
            },
          },
        },
      });
    });

    return this.toResponse(
      updated,
      updated.members[0]?.role ?? TripRole.OWNER,
    );
  }

  async remove(tripId: string): Promise<void> {
    await this.prisma.trip.delete({ where: { id: tripId } });
  }

  private toResponse(
    trip: {
      id: string;
      title: string;
      description: string | null;
      destination: string;
      coverImageUrl: string | null;
      startDate: Date;
      endDate: Date;
      budgetAmount: { toFixed: (digits: number) => string } | null;
      currency: string;
      isPublic: boolean;
      createdById: string;
      createdAt: Date;
      updatedAt: Date;
      _count: { members: number; itineraryDays: number };
    },
    myRole: TripRole,
  ): TripResponse {
    return {
      id: trip.id,
      title: trip.title,
      description: trip.description,
      destination: trip.destination,
      coverImageUrl: trip.coverImageUrl,
      startDate: formatDateOnly(trip.startDate),
      endDate: formatDateOnly(trip.endDate),
      budgetAmount:
        trip.budgetAmount !== null ? trip.budgetAmount.toFixed(2) : null,
      currency: trip.currency,
      isPublic: trip.isPublic,
      createdById: trip.createdById,
      myRole,
      memberCount: trip._count.members,
      dayCount: trip._count.itineraryDays,
      createdAt: trip.createdAt,
      updatedAt: trip.updatedAt,
    };
  }
}
