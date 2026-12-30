import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SystemRole } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service.js';
import { hashPassword } from '../auth/utils/password.util.js';
import { UsersService } from './users.service.js';

function createMockPrisma() {
  const prisma = {
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    refreshToken: {
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation(
    async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma),
  );
  return prisma;
}

describe('UsersService', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let service: UsersService;

  beforeEach(() => {
    prisma = createMockPrisma();
    service = new UsersService(prisma as unknown as PrismaService);
  });

  it('findSafeById returns safe projection without passwordHash', async () => {
    const safeUser = {
      id: 'user-1',
      email: 'alice@example.com',
      fullName: 'Alice',
      avatarUrl: null,
      systemRole: SystemRole.USER,
      isEmailVerified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    prisma.user.findUnique.mockResolvedValue(safeUser);

    const result = await service.findSafeById('user-1');

    expect(result).toEqual(safeUser);
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: {
        id: true,
        email: true,
        fullName: true,
        avatarUrl: true,
        systemRole: true,
        isEmailVerified: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  });

  it('findSafeById throws NotFoundException when missing', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(service.findSafeById('missing')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('findByEmail trims and lowercases email', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await service.findByEmail('  Alice@Example.COM ');

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: 'alice@example.com' },
    });
  });

  it('updateProfile updates only provided fields and returns SafeUser', async () => {
    const updated = {
      id: 'user-1',
      email: 'alice@example.com',
      fullName: 'Alice Nguyen',
      avatarUrl: 'https://example.com/a.png',
      systemRole: SystemRole.USER,
      isEmailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    prisma.user.update.mockResolvedValue(updated);

    const result = await service.updateProfile('user-1', {
      fullName: 'Alice Nguyen',
      avatarUrl: 'https://example.com/a.png',
    });

    expect(result).toEqual(updated);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: {
        fullName: 'Alice Nguyen',
        avatarUrl: 'https://example.com/a.png',
      },
      select: expect.objectContaining({ id: true, email: true }),
    });
  });

  it('changePassword throws BadRequestException when current password is wrong', async () => {
    const passwordHash = await hashPassword('CorrectPass1!');
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      passwordHash,
    });

    await expect(
      service.changePassword('user-1', {
        currentPassword: 'WrongPassword!',
        newPassword: 'NewPassword123!',
      }),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('changePassword updates passwordHash and revokes all active refresh tokens in a transaction', async () => {
    const passwordHash = await hashPassword('OldPassword1!');
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      passwordHash,
    });
    prisma.user.update.mockResolvedValue({ id: 'user-1' });
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });

    const result = await service.changePassword('user-1', {
      currentPassword: 'OldPassword1!',
      newPassword: 'NewPassword123!',
    });

    expect(result).toEqual({ message: 'Password changed' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { passwordHash: expect.any(String) },
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });
});
