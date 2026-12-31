import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SystemRole, TripRole } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { AllExceptionsFilter } from './../src/common/filters/all-exceptions.filter.js';
import { TransformInterceptor } from './../src/common/interceptors/transform.interceptor.js';
import { PrismaService } from './../src/database/prisma.service.js';

const OWNER_EMAIL = 'e2e-trips-owner@tripmate.local';
const MEMBER_EMAIL = 'e2e-trips-member@tripmate.local';
const ADMIN_EMAIL = 'e2e-trips-admin@tripmate.local';
const PASSWORD = 'TripPassword123!';

async function registerAndLogin(
  app: INestApplication<App>,
  email: string,
  fullName: string,
): Promise<{ userId: string; accessToken: string }> {
  const regRes = await request(app.getHttpServer())
    .post('/api/v1/auth/register')
    .send({ email, password: PASSWORD, fullName })
    .expect(201);
  const loginRes = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .send({ email, password: PASSWORD })
    .expect(200);
  return {
    userId: regRes.body.data.user.id as string,
    accessToken: loginRes.body.data.accessToken as string,
  };
}

describe('Trips CRUD & Shrink-Date Warning (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.init();

    prisma = app.get(PrismaService);
    await prisma.trip.deleteMany({
      where: {
        createdBy: { email: { in: [OWNER_EMAIL, MEMBER_EMAIL, ADMIN_EMAIL] } },
      },
    });
    await prisma.user.deleteMany({
      where: { email: { in: [OWNER_EMAIL, MEMBER_EMAIL, ADMIN_EMAIL] } },
    });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.trip.deleteMany({
        where: {
          createdBy: {
            email: { in: [OWNER_EMAIL, MEMBER_EMAIL, ADMIN_EMAIL] },
          },
        },
      });
      await prisma.user.deleteMany({
        where: { email: { in: [OWNER_EMAIL, MEMBER_EMAIL, ADMIN_EMAIL] } },
      });
    }
    if (app) {
      await app.close();
    }
  });

  it('supports CRUD, enforces RBAC (incl. non-bypass ADMIN), and warns on shrinking days with activities', async () => {
    const owner = await registerAndLogin(app, OWNER_EMAIL, 'Trip Owner');
    const member = await registerAndLogin(app, MEMBER_EMAIL, 'Trip Member');
    const admin = await registerAndLogin(app, ADMIN_EMAIL, 'System Admin');

    await prisma.user.update({
      where: { id: admin.userId },
      data: { systemRole: SystemRole.ADMIN },
    });
    // Re-login admin so JWT carries ADMIN role
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: ADMIN_EMAIL, password: PASSWORD })
      .expect(200);
    const adminToken = adminLogin.body.data.accessToken as string;

    // 1. Create trip with cover URL (4 days: 2026-12-30..2027-01-02)
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/trips')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        title: 'Đà Lạt cuối năm',
        destination: 'Đà Lạt',
        coverImageUrl: 'https://example.com/dalat.jpg',
        startDate: '2026-12-30',
        endDate: '2027-01-02',
        budgetAmount: 6000000,
      })
      .expect(201);

    const tripId = createRes.body.data.id as string;
    expect(createRes.body.data.myRole).toBe(TripRole.OWNER);
    expect(createRes.body.data.dayCount).toBe(4);
    expect(createRes.body.data.coverImageUrl).toBe('https://example.com/dalat.jpg');
    expect(createRes.body.data.startDate).toBe('2026-12-30');
    expect(createRes.body.data.endDate).toBe('2027-01-02');

    // 2. List & detail
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/trips')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(listRes.body.data.some((t: { id: string }) => t.id === tripId)).toBe(true);

    // 3. RBAC: ADMIN without TripMember is denied 403
    await request(app.getHttpServer())
      .get(`/api/v1/trips/${tripId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);

    // Add member as MEMBER -> can GET, cannot PATCH/DELETE
    await prisma.tripMember.create({
      data: { tripId, userId: member.userId, role: TripRole.MEMBER },
    });
    await request(app.getHttpServer())
      .get(`/api/v1/trips/${tripId}`)
      .set('Authorization', `Bearer ${member.accessToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/trips/${tripId}`)
      .set('Authorization', `Bearer ${member.accessToken}`)
      .send({ title: 'Should Fail' })
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/api/v1/trips/${tripId}`)
      .set('Authorization', `Bearer ${member.accessToken}`)
      .expect(403);

    // 4. Add an Activity on day 4 (2027-01-02)
    const day4 = await prisma.itineraryDay.findUniqueOrThrow({
      where: { tripId_dayNumber: { tripId, dayNumber: 4 } },
    });
    await prisma.activity.create({
      data: { dayId: day4.id, title: 'Săn mây Cầu Đất', orderIndex: 0 },
    });

    // 5. Shrink endDate to 2026-12-31 WITHOUT confirmShrinkDates -> 409 warning!
    const conflictRes = await request(app.getHttpServer())
      .patch(`/api/v1/trips/${tripId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ endDate: '2026-12-31' })
      .expect(409);

    expect(conflictRes.body.requiresConfirmation).toBe(true);
    expect(conflictRes.body.totalAffectedActivities).toBe(1);
    expect(conflictRes.body.affectedDays).toEqual([
      expect.objectContaining({
        dayNumber: 4,
        date: '2027-01-02',
        activityCount: 1,
      }),
    ]);

    // 6. Shrink WITH confirmShrinkDates: true -> 200, day 4 & activity deleted
    const shrinkRes = await request(app.getHttpServer())
      .patch(`/api/v1/trips/${tripId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ endDate: '2026-12-31', confirmShrinkDates: true })
      .expect(200);

    expect(shrinkRes.body.data.endDate).toBe('2026-12-31');
    expect(shrinkRes.body.data.dayCount).toBe(2);
    const remainingActivities = await prisma.activity.count({
      where: { day: { tripId } },
    });
    expect(remainingActivities).toBe(0);

    // 6b. Shift startDate earlier with an activity on day 1 -> renumbers safely without collision
    const day1 = await prisma.itineraryDay.findUniqueOrThrow({
      where: { tripId_dayNumber: { tripId, dayNumber: 1 } },
    });
    await prisma.activity.create({
      data: { dayId: day1.id, title: 'Ăn sáng bánh căn', orderIndex: 0 },
    });
    const shiftRes = await request(app.getHttpServer())
      .patch(`/api/v1/trips/${tripId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ startDate: '2026-12-29' })
      .expect(200);
    expect(shiftRes.body.data.startDate).toBe('2026-12-29');
    expect(shiftRes.body.data.dayCount).toBe(3);
    const shiftedDay2 = await prisma.itineraryDay.findUniqueOrThrow({
      where: { tripId_dayNumber: { tripId, dayNumber: 2 } },
      include: { activities: true },
    });
    expect(shiftedDay2.activities).toHaveLength(1);

    // 6c. Invalid / reversed dates -> 400
    await request(app.getHttpServer())
      .patch(`/api/v1/trips/${tripId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ endDate: '2026-12-20' })
      .expect(400);

    // 6d. Overflow budgetAmount >= 10^12 -> 400
    await request(app.getHttpServer())
      .patch(`/api/v1/trips/${tripId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ budgetAmount: 1_000_000_000_000 })
      .expect(400);

    // 7. Delete trip -> 204
    await request(app.getHttpServer())
      .delete(`/api/v1/trips/${tripId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(204);
  });
});
