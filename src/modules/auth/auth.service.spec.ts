import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import { AuthTokenType, Prisma, SystemRole } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service.js';
import type { UsersService } from '../users/users.service.js';
import { AuthService } from './auth.service.js';
import { hashPassword } from './utils/password.util.js';
import { hashToken } from './utils/token.util.js';

function createMockPrisma() {
  const prisma = {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    refreshToken: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    authToken: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation(
    async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma),
  );
  return prisma;
}

describe('AuthService', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let usersService: { findByEmail: ReturnType<typeof vi.fn> };
  let jwtService: { signAsync: ReturnType<typeof vi.fn> };
  let configService: { get: ReturnType<typeof vi.fn> };
  let service: AuthService;

  beforeEach(() => {
    prisma = createMockPrisma();
    usersService = { findByEmail: vi.fn() };
    jwtService = { signAsync: vi.fn().mockResolvedValue('signed-access-jwt') };
    configService = {
      get: vi.fn((key: string, fallback?: string) => {
        if (key === 'JWT_ACCESS_SECRET') return 'test-access-secret';
        if (key === 'NODE_ENV') return 'test';
        return fallback;
      }),
    };
    service = new AuthService(
      prisma as unknown as PrismaService,
      usersService as unknown as UsersService,
      jwtService as unknown as JwtService,
      configService as unknown as ConfigService,
    );
  });

  it('register normalizes email, hashes password, creates User + AuthToken in tx', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({
      id: 'u1',
      email: 'alice@example.com',
      fullName: 'Alice',
      avatarUrl: null,
      systemRole: SystemRole.USER,
      isEmailVerified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prisma.authToken.create.mockResolvedValue({ id: 't1' });

    const result = await service.register({
      email: '  Alice@Example.COM ',
      password: 'StrongPassword1!',
      fullName: 'Alice',
    });

    expect(result.user.email).toBe('alice@example.com');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'alice@example.com',
          fullName: 'Alice',
          systemRole: SystemRole.USER,
          isEmailVerified: false,
        }),
      }),
    );
    expect(prisma.authToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'u1',
          type: AuthTokenType.EMAIL_VERIFY,
          tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      }),
    );
  });

  it('register throws ConflictException on case-insensitive duplicate email', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1' });

    await expect(
      service.register({
        email: 'ALICE@example.com',
        password: 'StrongPassword1!',
        fullName: 'Alice',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('login returns accessToken, safe user, and stores hashed refresh token', async () => {
    const passwordHash = await hashPassword('StrongPassword1!');
    usersService.findByEmail.mockResolvedValue({
      id: 'u1',
      email: 'alice@example.com',
      passwordHash,
      fullName: 'Alice',
      avatarUrl: null,
      systemRole: SystemRole.USER,
      isEmailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prisma.refreshToken.create.mockResolvedValue({ id: 'rt1' });

    const result = await service.login({
      email: 'Alice@Example.com',
      password: 'StrongPassword1!',
    });

    expect(result.accessToken).toBe('signed-access-jwt');
    expect(result.user).not.toHaveProperty('passwordHash');
    expect(result.refreshToken.length).toBeGreaterThanOrEqual(32);
    expect(prisma.refreshToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'u1',
          tokenHash: hashToken(result.refreshToken),
        }),
      }),
    );
  });

  it('login throws UnauthorizedException on wrong password', async () => {
    const passwordHash = await hashPassword('StrongPassword1!');
    usersService.findByEmail.mockResolvedValue({
      id: 'u1',
      email: 'alice@example.com',
      passwordHash,
    });

    await expect(
      service.login({ email: 'alice@example.com', password: 'WrongPassword!' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('refresh rejects revoked or expired refresh token with 401', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'rt1',
      userId: 'u1',
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      user: { id: 'u1', email: 'a@b.com', systemRole: SystemRole.USER },
    });

    await expect(service.refresh('old-token')).rejects.toThrow(
      UnauthorizedException,
    );

    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'rt2',
      userId: 'u1',
      revokedAt: null,
      expiresAt: new Date(Date.now() - 60_000),
      user: { id: 'u1', email: 'a@b.com', systemRole: SystemRole.USER },
    });

    await expect(service.refresh('expired-token')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('refresh rotates token atomically inside transaction', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'rt1',
      userId: 'u1',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      user: { id: 'u1', email: 'alice@example.com', systemRole: SystemRole.USER },
    });
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });
    prisma.refreshToken.create.mockResolvedValue({ id: 'rt2' });

    const result = await service.refresh('valid-token');

    expect(result.accessToken).toBe('signed-access-jwt');
    expect(result.refreshToken).not.toBe('valid-token');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'rt1',
        revokedAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      data: { revokedAt: expect.any(Date) },
    });
    expect(prisma.refreshToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'u1',
          tokenHash: hashToken(result.refreshToken),
        }),
      }),
    );
  });

  it('forgotPassword returns generic message without revealing user existence', async () => {
    usersService.findByEmail.mockResolvedValue(null);

    const result = await service.forgotPassword({ email: 'nobody@example.com' });

    expect(result).toEqual({
      message: 'If account exists, reset email sent',
    });
    expect(prisma.authToken.create).not.toHaveBeenCalled();
  });

  it('resetPassword updates password, marks token used, and revokes all refresh tokens', async () => {
    prisma.authToken.findUnique.mockResolvedValue({
      id: 'at1',
      userId: 'u1',
      type: AuthTokenType.PASSWORD_RESET,
      usedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });

    prisma.authToken.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.resetPassword({
      token: 'raw-reset-token',
      newPassword: 'NewStrongPassword1!',
    });

    expect(result).toEqual({ message: 'Password updated' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.authToken.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'at1',
        usedAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      data: { usedAt: expect.any(Date) },
    });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { passwordHash: expect.any(String) },
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('verifyEmail throws BadRequestException on used or wrong-type token', async () => {
    prisma.authToken.findUnique.mockResolvedValue({
      id: 'at1',
      userId: 'u1',
      type: AuthTokenType.PASSWORD_RESET,
      usedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });

    await expect(service.verifyEmail({ token: 'wrong-type' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('register maps concurrent P2002 unique error to ConflictException', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.$transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '6.19.3',
      }),
    );

    await expect(
      service.register({
        email: 'race@example.com',
        password: 'StrongPassword1!',
        fullName: 'Race User',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('refresh rejects concurrent double-use when conditional updateMany updates 0 rows', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'rt1',
      userId: 'u1',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      user: { id: 'u1', email: 'alice@example.com', systemRole: SystemRole.USER },
    });
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.refresh('raced-token')).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('resetPassword rejects concurrent double-use when AuthToken updateMany updates 0 rows', async () => {
    prisma.authToken.findUnique.mockResolvedValue({
      id: 'at1',
      userId: 'u1',
      type: AuthTokenType.PASSWORD_RESET,
      usedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });
    prisma.authToken.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.resetPassword({
        token: 'raced-reset',
        newPassword: 'NewStrongPassword1!',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('verifyEmail marks email verified and consumes token once on happy path', async () => {
    prisma.authToken.findUnique.mockResolvedValue({
      id: 'at-verify',
      userId: 'u1',
      type: AuthTokenType.EMAIL_VERIFY,
      usedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });
    prisma.authToken.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.update.mockResolvedValue({ id: 'u1', isEmailVerified: true });

    const result = await service.verifyEmail({ token: 'valid-verify-token' });

    expect(result).toEqual({ message: 'Email verified' });
    expect(prisma.authToken.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'at-verify',
        usedAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      data: { usedAt: expect.any(Date) },
    });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { isEmailVerified: true },
    });
  });

  it('verifyEmail rejects already-used or expired tokens', async () => {
    prisma.authToken.findUnique.mockResolvedValue({
      id: 'at-used',
      userId: 'u1',
      type: AuthTokenType.EMAIL_VERIFY,
      usedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    await expect(service.verifyEmail({ token: 'used-token' })).rejects.toThrow(
      BadRequestException,
    );

    prisma.authToken.findUnique.mockResolvedValue({
      id: 'at-expired',
      userId: 'u1',
      type: AuthTokenType.EMAIL_VERIFY,
      usedAt: null,
      expiresAt: new Date(Date.now() - 60_000),
    });
    await expect(
      service.verifyEmail({ token: 'expired-token' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('resetPassword rejects already-used, expired, or wrong-type tokens', async () => {
    prisma.authToken.findUnique.mockResolvedValue({
      id: 'at-used',
      userId: 'u1',
      type: AuthTokenType.PASSWORD_RESET,
      usedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    await expect(
      service.resetPassword({ token: 'used', newPassword: 'NewPassword123!' }),
    ).rejects.toThrow(BadRequestException);

    prisma.authToken.findUnique.mockResolvedValue({
      id: 'at-expired',
      userId: 'u1',
      type: AuthTokenType.PASSWORD_RESET,
      usedAt: null,
      expiresAt: new Date(Date.now() - 60_000),
    });
    await expect(
      service.resetPassword({
        token: 'expired',
        newPassword: 'NewPassword123!',
      }),
    ).rejects.toThrow(BadRequestException);

    prisma.authToken.findUnique.mockResolvedValue({
      id: 'at-wrong',
      userId: 'u1',
      type: AuthTokenType.EMAIL_VERIFY,
      usedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await expect(
      service.resetPassword({ token: 'wrong', newPassword: 'NewPassword123!' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('forgotPassword creates hashed PASSWORD_RESET token when user exists', async () => {
    usersService.findByEmail.mockResolvedValue({
      id: 'u1',
      email: 'alice@example.com',
    });
    prisma.authToken.create.mockResolvedValue({ id: 'at-reset' });

    const result = await service.forgotPassword({ email: 'alice@example.com' });

    expect(result).toEqual({ message: 'If account exists, reset email sent' });
    expect(prisma.authToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'u1',
          type: AuthTokenType.PASSWORD_RESET,
          tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      }),
    );
  });

  it('logout revokes refresh token when provided and is a no-op when missing', async () => {
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });

    await expect(service.logout('some-token')).resolves.toEqual({
      message: 'Logged out',
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: {
        tokenHash: hashToken('some-token'),
        revokedAt: null,
      },
      data: { revokedAt: expect.any(Date) },
    });

    prisma.refreshToken.updateMany.mockClear();
    await expect(service.logout(undefined)).resolves.toEqual({
      message: 'Logged out',
    });
    expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
  });
});
