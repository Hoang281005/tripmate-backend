import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SystemRole, TripRole } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service.js';
import { TripRolesGuard } from './trip-roles.guard.js';

function createMockContext(request: {
  user?: { id?: string; systemRole?: SystemRole };
  params?: Record<string, string | undefined>;
}): ExecutionContext {
  return {
    getHandler: vi.fn(),
    getClass: vi.fn(),
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('TripRolesGuard', () => {
  it('allows access when no @TripRoles metadata is set', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const prisma = {
      tripMember: { findUnique: vi.fn() },
    } as unknown as PrismaService;
    const guard = new TripRolesGuard(reflector, prisma);

    await expect(guard.canActivate(createMockContext({}))).resolves.toBe(true);
    expect(prisma.tripMember.findUnique).not.toHaveBeenCalled();
  });

  it('allows access when TripMember row exists with an allowed role', async () => {
    const reflector = {
      getAllAndOverride: vi
        .fn()
        .mockReturnValue([TripRole.OWNER, TripRole.EDITOR]),
    } as unknown as Reflector;
    const prisma = {
      tripMember: {
        findUnique: vi.fn().mockResolvedValue({ role: TripRole.EDITOR }),
      },
    } as unknown as PrismaService;
    const guard = new TripRolesGuard(reflector, prisma);

    const context = createMockContext({
      user: { id: 'user-1', systemRole: SystemRole.USER },
      params: { tripId: 'trip-1' },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(prisma.tripMember.findUnique).toHaveBeenCalledWith({
      where: {
        tripId_userId: {
          tripId: 'trip-1',
          userId: 'user-1',
        },
      },
    });
  });

  it('throws ForbiddenException when user is not a member of the trip', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([TripRole.MEMBER]),
    } as unknown as Reflector;
    const prisma = {
      tripMember: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;
    const guard = new TripRolesGuard(reflector, prisma);

    const context = createMockContext({
      user: { id: 'user-1', systemRole: SystemRole.USER },
      params: { tripId: 'trip-1' },
    });

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when TripMember role is not in required roles', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([TripRole.OWNER]),
    } as unknown as Reflector;
    const prisma = {
      tripMember: {
        findUnique: vi.fn().mockResolvedValue({ role: TripRole.MEMBER }),
      },
    } as unknown as PrismaService;
    const guard = new TripRolesGuard(reflector, prisma);

    const context = createMockContext({
      user: { id: 'user-1', systemRole: SystemRole.USER },
      params: { tripId: 'trip-1' },
    });

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when user.systemRole is ADMIN and user has NO TripMember row', async () => {
    const reflector = {
      getAllAndOverride: vi
        .fn()
        .mockReturnValue([TripRole.OWNER, TripRole.EDITOR, TripRole.MEMBER]),
    } as unknown as Reflector;
    const prisma = {
      tripMember: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;
    const guard = new TripRolesGuard(reflector, prisma);

    const context = createMockContext({
      user: { id: 'admin-1', systemRole: SystemRole.ADMIN },
      params: { tripId: 'private-trip-1' },
    });

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
    expect(prisma.tripMember.findUnique).toHaveBeenCalledWith({
      where: {
        tripId_userId: {
          tripId: 'private-trip-1',
          userId: 'admin-1',
        },
      },
    });
  });

  it('throws ForbiddenException when params.tripId is missing', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([TripRole.MEMBER]),
    } as unknown as Reflector;
    const prisma = {
      tripMember: { findUnique: vi.fn() },
    } as unknown as PrismaService;
    const guard = new TripRolesGuard(reflector, prisma);

    const context = createMockContext({
      user: { id: 'user-1', systemRole: SystemRole.USER },
      params: {},
    });

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
    expect(prisma.tripMember.findUnique).not.toHaveBeenCalled();
  });

  it('throws ForbiddenException when user.id is missing', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([TripRole.MEMBER]),
    } as unknown as Reflector;
    const prisma = {
      tripMember: { findUnique: vi.fn() },
    } as unknown as PrismaService;
    const guard = new TripRolesGuard(reflector, prisma);

    const context = createMockContext({
      user: { systemRole: SystemRole.USER },
      params: { tripId: 'trip-1' },
    });

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
    expect(prisma.tripMember.findUnique).not.toHaveBeenCalled();
  });
});
