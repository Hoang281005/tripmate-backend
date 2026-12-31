import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { TripRole } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service.js';
import { TripsService } from './trips.service.js';

function createMockPrisma() {
  const prisma = {
    trip: {
      create: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    tripMember: {
      create: vi.fn(),
    },
    itineraryDay: {
      findMany: vi.fn(),
      createMany: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation(
    async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma),
  );
  return prisma;
}

const baseTrip = {
  id: 'trip-1',
  title: 'Đà Lạt 4 ngày',
  description: null,
  destination: 'Đà Lạt',
  coverImageUrl: 'https://example.com/cover.jpg',
  startDate: new Date('2026-12-30T00:00:00.000Z'),
  endDate: new Date('2027-01-02T00:00:00.000Z'),
  budgetAmount: { toFixed: (n: number) => (5000000).toFixed(n) },
  currency: 'VND',
  isPublic: false,
  createdById: 'user-1',
  createdAt: new Date('2026-12-31T00:00:00.000Z'),
  updatedAt: new Date('2026-12-31T00:00:00.000Z'),
};

describe('TripsService', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let service: TripsService;

  beforeEach(() => {
    prisma = createMockPrisma();
    service = new TripsService(prisma as unknown as PrismaService);
  });

  it('create creates Trip, OWNER TripMember, and auto-generates ItineraryDays in a transaction', async () => {
    prisma.trip.create.mockResolvedValue({ ...baseTrip });
    prisma.tripMember.create.mockResolvedValue({ id: 'm1', role: TripRole.OWNER });
    prisma.itineraryDay.createMany.mockResolvedValue({ count: 4 });

    const result = await service.create('user-1', {
      title: 'Đà Lạt 4 ngày',
      destination: 'Đà Lạt',
      coverImageUrl: 'https://example.com/cover.jpg',
      startDate: '2026-12-30',
      endDate: '2027-01-02',
      budgetAmount: 5000000,
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.tripMember.create).toHaveBeenCalledWith({
      data: {
        tripId: 'trip-1',
        userId: 'user-1',
        role: TripRole.OWNER,
      },
    });
    expect(prisma.itineraryDay.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          tripId: 'trip-1',
          dayNumber: 1,
          date: new Date('2026-12-30T00:00:00.000Z'),
        }),
        expect.objectContaining({
          tripId: 'trip-1',
          dayNumber: 4,
          date: new Date('2027-01-02T00:00:00.000Z'),
        }),
      ]),
    });
    expect(result.myRole).toBe(TripRole.OWNER);
    expect(result.startDate).toBe('2026-12-30');
    expect(result.endDate).toBe('2027-01-02');
    expect(result.budgetAmount).toBe('5000000.00');
  });

  it('create rejects endDate < startDate with BadRequestException', async () => {
    await expect(
      service.create('user-1', {
        title: 'Bad dates',
        destination: 'Hue',
        startDate: '2027-01-05',
        endDate: '2027-01-01',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('update rejects partial date update producing endDate < startDate', async () => {
    prisma.trip.findUnique.mockResolvedValue({
      ...baseTrip,
      members: [{ role: TripRole.OWNER }],
      _count: { members: 1, itineraryDays: 4 },
    });

    await expect(
      service.update('trip-1', 'user-1', { endDate: '2026-12-20' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('update throws ConflictException warning when shrinking dates drops days with activities', async () => {
    prisma.trip.findUnique.mockResolvedValue({
      ...baseTrip,
      members: [{ role: TripRole.OWNER }],
      _count: { members: 1, itineraryDays: 4 },
    });
    prisma.itineraryDay.findMany.mockResolvedValue([
      {
        id: 'd1',
        dayNumber: 1,
        date: new Date('2026-12-30T00:00:00.000Z'),
        title: 'Ngày 1',
        _count: { activities: 2 },
      },
      {
        id: 'd2',
        dayNumber: 2,
        date: new Date('2026-12-31T00:00:00.000Z'),
        title: 'Ngày 2',
        _count: { activities: 0 },
      },
      {
        id: 'd3',
        dayNumber: 3,
        date: new Date('2027-01-01T00:00:00.000Z'),
        title: 'Ngày 3',
        _count: { activities: 1 },
      },
      {
        id: 'd4',
        dayNumber: 4,
        date: new Date('2027-01-02T00:00:00.000Z'),
        title: 'Ngày 4',
        _count: { activities: 3 },
      },
    ]);

    let thrown: ConflictException | null = null;
    try {
      await service.update('trip-1', 'user-1', { endDate: '2026-12-31' });
    } catch (err) {
      thrown = err as ConflictException;
    }

    expect(thrown).toBeInstanceOf(ConflictException);
    const response = thrown!.getResponse() as {
      requiresConfirmation: boolean;
      totalAffectedActivities: number;
      affectedDays: Array<{ dayNumber: number; activityCount: number }>;
    };
    expect(response.requiresConfirmation).toBe(true);
    expect(response.totalAffectedActivities).toBe(4);
    expect(response.affectedDays).toHaveLength(2);
    expect(prisma.itineraryDay.deleteMany).not.toHaveBeenCalled();
    expect(prisma.trip.update).not.toHaveBeenCalled();
  });

  it('update shrinks dates and removes affected days when confirmShrinkDates is true', async () => {
    prisma.trip.findUnique.mockResolvedValue({
      ...baseTrip,
      members: [{ role: TripRole.OWNER }],
      _count: { members: 1, itineraryDays: 4 },
    });
    prisma.itineraryDay.findMany.mockResolvedValue([
      {
        id: 'd1',
        dayNumber: 1,
        date: new Date('2026-12-30T00:00:00.000Z'),
        title: 'Ngày 1',
        _count: { activities: 2 },
      },
      {
        id: 'd2',
        dayNumber: 2,
        date: new Date('2026-12-31T00:00:00.000Z'),
        title: 'Ngày 2',
        _count: { activities: 0 },
      },
      {
        id: 'd3',
        dayNumber: 3,
        date: new Date('2027-01-01T00:00:00.000Z'),
        title: 'Ngày 3',
        _count: { activities: 1 },
      },
    ]);
    prisma.itineraryDay.deleteMany.mockResolvedValue({ count: 1 });
    prisma.trip.update.mockResolvedValue({
      ...baseTrip,
      endDate: new Date('2026-12-31T00:00:00.000Z'),
      members: [{ role: TripRole.OWNER }],
      _count: { members: 1, itineraryDays: 2 },
    });

    const result = await service.update('trip-1', 'user-1', {
      endDate: '2026-12-31',
      confirmShrinkDates: true,
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.itineraryDay.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['d3'] } },
    });
    expect(result.endDate).toBe('2026-12-31');
    expect(result.dayCount).toBe(2);
  });

  it('update shrinks empty dropped days without requiring confirmShrinkDates', async () => {
    prisma.trip.findUnique.mockResolvedValue({
      ...baseTrip,
      members: [{ role: TripRole.OWNER }],
      _count: { members: 1, itineraryDays: 3 },
    });
    prisma.itineraryDay.findMany.mockResolvedValue([
      {
        id: 'd1',
        dayNumber: 1,
        date: new Date('2026-12-30T00:00:00.000Z'),
        title: 'Ngày 1',
        _count: { activities: 1 },
      },
      {
        id: 'd2',
        dayNumber: 2,
        date: new Date('2026-12-31T00:00:00.000Z'),
        title: 'Ngày 2',
        _count: { activities: 0 },
      },
    ]);
    prisma.itineraryDay.deleteMany.mockResolvedValue({ count: 1 });
    prisma.trip.update.mockResolvedValue({
      ...baseTrip,
      endDate: new Date('2026-12-30T00:00:00.000Z'),
      members: [{ role: TripRole.OWNER }],
      _count: { members: 1, itineraryDays: 1 },
    });

    const result = await service.update('trip-1', 'user-1', {
      endDate: '2026-12-30',
    });

    expect(prisma.itineraryDay.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['d2'] } },
    });
    expect(result.dayCount).toBe(1);
  });

  it('update extends dates by appending only missing days', async () => {
    prisma.trip.findUnique.mockResolvedValue({
      ...baseTrip,
      endDate: new Date('2026-12-31T00:00:00.000Z'),
      members: [{ role: TripRole.OWNER }],
      _count: { members: 1, itineraryDays: 2 },
    });
    prisma.itineraryDay.findMany.mockResolvedValue([
      {
        id: 'd1',
        dayNumber: 1,
        date: new Date('2026-12-30T00:00:00.000Z'),
        title: 'Ngày 1',
        _count: { activities: 1 },
      },
      {
        id: 'd2',
        dayNumber: 2,
        date: new Date('2026-12-31T00:00:00.000Z'),
        title: 'Ngày 2',
        _count: { activities: 0 },
      },
    ]);
    prisma.itineraryDay.createMany.mockResolvedValue({ count: 1 });
    prisma.trip.update.mockResolvedValue({
      ...baseTrip,
      endDate: new Date('2027-01-01T00:00:00.000Z'),
      members: [{ role: TripRole.OWNER }],
      _count: { members: 1, itineraryDays: 3 },
    });

    const result = await service.update('trip-1', 'user-1', {
      endDate: '2027-01-01',
    });

    expect(prisma.itineraryDay.deleteMany).not.toHaveBeenCalled();
    expect(prisma.itineraryDay.createMany).toHaveBeenCalledWith({
      data: [
        {
          tripId: 'trip-1',
          dayNumber: 3,
          date: new Date('2027-01-01T00:00:00.000Z'),
          title: 'Ngày 3',
        },
      ],
    });
    expect(result.dayCount).toBe(3);
  });

  it('findById throws NotFoundException when trip does not exist', async () => {
    prisma.trip.findUnique.mockResolvedValue(null);

    await expect(service.findById('missing', 'user-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('listForUser scopes by member userId, search filter, and returns pagination meta', async () => {
    prisma.trip.findMany.mockResolvedValue([
      {
        ...baseTrip,
        members: [{ role: TripRole.EDITOR }],
        _count: { members: 3, itineraryDays: 4 },
      },
    ]);
    prisma.trip.count.mockResolvedValue(1);

    const result = await service.listForUser('user-2', {
      page: 2,
      limit: 10,
      search: 'Đà Lạt',
    });

    expect(result.meta).toEqual({ page: 2, limit: 10, total: 1 });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].myRole).toBe(TripRole.EDITOR);
    expect(prisma.trip.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10,
      }),
    );
  });

  it('update shifts startDate earlier using two-phase negative dayNumber renumbering', async () => {
    prisma.trip.findUnique.mockResolvedValue({
      ...baseTrip,
      startDate: new Date('2026-12-30T00:00:00.000Z'),
      endDate: new Date('2026-12-31T00:00:00.000Z'),
      members: [{ role: TripRole.OWNER }],
      _count: { members: 1, itineraryDays: 2 },
    });
    prisma.itineraryDay.findMany.mockResolvedValue([
      {
        id: 'd1',
        dayNumber: 1,
        date: new Date('2026-12-30T00:00:00.000Z'),
        title: 'Ngày 1',
        _count: { activities: 1 },
      },
      {
        id: 'd2',
        dayNumber: 2,
        date: new Date('2026-12-31T00:00:00.000Z'),
        title: 'Ngày 2',
        _count: { activities: 0 },
      },
    ]);
    prisma.itineraryDay.update.mockResolvedValue({});
    prisma.itineraryDay.createMany.mockResolvedValue({ count: 1 });
    prisma.trip.update.mockResolvedValue({
      ...baseTrip,
      startDate: new Date('2026-12-29T00:00:00.000Z'),
      endDate: new Date('2026-12-31T00:00:00.000Z'),
      members: [{ role: TripRole.OWNER }],
      _count: { members: 1, itineraryDays: 3 },
    });

    await service.update('trip-1', 'user-1', { startDate: '2026-12-29' });

    expect(prisma.itineraryDay.update.mock.calls.map((c) => c[0])).toEqual([
      { where: { id: 'd1' }, data: { dayNumber: -2 } },
      { where: { id: 'd2' }, data: { dayNumber: -3 } },
      { where: { id: 'd1' }, data: { dayNumber: 2 } },
      { where: { id: 'd2' }, data: { dayNumber: 3 } },
    ]);
    expect(prisma.itineraryDay.createMany).toHaveBeenCalledWith({
      data: [
        {
          tripId: 'trip-1',
          dayNumber: 1,
          date: new Date('2026-12-29T00:00:00.000Z'),
          title: 'Ngày 1',
        },
      ],
    });
  });

  it('remove deletes trip by id', async () => {
    prisma.trip.delete.mockResolvedValue({ id: 'trip-1' });

    await service.remove('trip-1');

    expect(prisma.trip.delete).toHaveBeenCalledWith({ where: { id: 'trip-1' } });
  });
});
