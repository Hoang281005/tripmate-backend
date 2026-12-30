import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { AllExceptionsFilter } from './../src/common/filters/all-exceptions.filter.js';
import { TransformInterceptor } from './../src/common/interceptors/transform.interceptor.js';
import { PrismaService } from './../src/database/prisma.service.js';

const TEST_EMAIL = 'e2e-auth-users@tripmate.local';
const INITIAL_PASSWORD = 'InitialPassword123!';
const UPDATED_PASSWORD = 'UpdatedPassword456!';

function extractRefreshCookie(setCookieHeader: string[] | string | undefined): string {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const refresh = cookies.find((c) => c.startsWith('refreshToken='));
  if (!refresh) {
    throw new Error('Missing refreshToken cookie in Set-Cookie header');
  }
  return refresh.split(';')[0];
}

describe('Auth & Users Lifecycle (e2e)', () => {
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
    await prisma.user.deleteMany({ where: { email: TEST_EMAIL } });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({ where: { email: TEST_EMAIL } });
    }
    if (app) {
      await app.close();
    }
  });

  it('completes register -> login -> me -> update -> refresh rotation -> change password -> logout', async () => {
    // 1. Register (case-insensitive email normalized, no passwordHash leaked)
    const registerRes = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: '  E2E-Auth-Users@TripMate.LOCAL ',
        password: INITIAL_PASSWORD,
        fullName: 'E2E Tester',
      })
      .expect(201);

    expect(registerRes.body.data.user.email).toBe(TEST_EMAIL);
    expect(registerRes.body.data.user).not.toHaveProperty('passwordHash');

    // 2. Duplicate register -> 409
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: TEST_EMAIL,
        password: INITIAL_PASSWORD,
        fullName: 'Duplicate Tester',
      })
      .expect(409);

    // 3. Login -> accessToken + httpOnly refreshToken cookie
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: TEST_EMAIL, password: INITIAL_PASSWORD })
      .expect(200);

    const accessToken = loginRes.body.data.accessToken as string;
    expect(accessToken).toBeTruthy();
    const rawSetCookie = loginRes.headers['set-cookie'];
    const cookieList = Array.isArray(rawSetCookie)
      ? rawSetCookie
      : rawSetCookie
        ? [rawSetCookie]
        : [];
    expect(cookieList.some((c) => /HttpOnly/i.test(c))).toBe(true);
    const refreshCookie1 = extractRefreshCookie(rawSetCookie);

    // 4. GET /users/me without token -> 401
    await request(app.getHttpServer()).get('/api/v1/users/me').expect(401);

    // 5. GET /users/me with Bearer token -> 200
    const meRes = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(meRes.body.data.email).toBe(TEST_EMAIL);
    expect(meRes.body.data).not.toHaveProperty('passwordHash');

    // 6. PATCH /users/me -> 200
    const updateRes = await request(app.getHttpServer())
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ fullName: 'E2E Updated' })
      .expect(200);
    expect(updateRes.body.data.fullName).toBe('E2E Updated');

    // 7. POST /auth/refresh rotates cookie
    const refreshRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', refreshCookie1)
      .expect(200);
    const refreshCookie2 = extractRefreshCookie(refreshRes.headers['set-cookie']);
    expect(refreshRes.body.data.accessToken).toBeTruthy();
    expect(refreshCookie2).not.toBe(refreshCookie1);

    // 8. Reusing rotated-out cookie -> 401
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', refreshCookie1)
      .expect(401);

    // 9. PATCH /users/me/password revokes active refresh sessions
    await request(app.getHttpServer())
      .patch('/api/v1/users/me/password')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        currentPassword: INITIAL_PASSWORD,
        newPassword: UPDATED_PASSWORD,
      })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', refreshCookie2)
      .expect(401);

    // 10. Logout clears cookie cleanly
    const logoutRes = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', refreshCookie2)
      .expect(200);
    expect(logoutRes.body.data).toEqual({ message: 'Logged out' });
  });
});
