import { PrismaClient, SystemRole } from '@prisma/client';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  // Minimal idempotent dev seed — safe to run repeatedly.
  // Replace passwordHash when password hashing is wired in the auth module.
  await prisma.user.upsert({
    where: { email: 'demo@tripmate.local' },
    update: {},
    create: {
      email: 'demo@tripmate.local',
      passwordHash: 'CHANGE_ME_DEV_ONLY_HASH',
      fullName: 'TripMate Demo User',
      systemRole: SystemRole.USER,
      isEmailVerified: true,
    },
  });
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
