import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { TripRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { TRIP_ROLES_KEY } from '../decorators/trip-roles.decorator.js';

@Injectable()
export class TripRolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<TripRole[]>(
      TRIP_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{
      user?: { id?: string };
      params?: { tripId?: string };
    }>();
    const userId = request.user?.id;
    const tripId = request.params?.tripId;

    if (!userId || !tripId) {
      throw new ForbiddenException('Trip access denied');
    }

    // Never bypass trip membership checks for SystemRole.ADMIN.
    const member = await this.prisma.tripMember.findUnique({
      where: {
        tripId_userId: {
          tripId,
          userId,
        },
      },
    });

    if (!member || !requiredRoles.includes(member.role)) {
      throw new ForbiddenException('Insufficient trip permissions');
    }

    return true;
  }
}
