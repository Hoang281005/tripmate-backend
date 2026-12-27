import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SystemRole } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { RolesGuard } from './roles.guard.js';

function createMockContext(user?: { id?: string; systemRole?: SystemRole }): ExecutionContext {
  return {
    getHandler: vi.fn(),
    getClass: vi.fn(),
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  it('allows access when no @Roles metadata is set', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(guard.canActivate(createMockContext())).toBe(true);
  });

  it('allows access when user.systemRole matches required role', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([SystemRole.ADMIN]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(
      guard.canActivate(createMockContext({ id: 'u1', systemRole: SystemRole.ADMIN })),
    ).toBe(true);
  });

  it('throws ForbiddenException when user.systemRole does not match', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([SystemRole.ADMIN]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(() =>
      guard.canActivate(createMockContext({ id: 'u1', systemRole: SystemRole.USER })),
    ).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when user is missing', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([SystemRole.USER]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(() => guard.canActivate(createMockContext(undefined))).toThrow(
      ForbiddenException,
    );
  });
});
