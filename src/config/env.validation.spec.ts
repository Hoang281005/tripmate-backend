import { validateEnv } from './env.validation.js';

describe('validateEnv', () => {
  const requiredVars = {
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/tripmate',
    JWT_ACCESS_SECRET: 'test-access-secret',
    JWT_REFRESH_SECRET: 'test-refresh-secret',
  };

  it('throws an Error when DATABASE_URL is missing', () => {
    const config = {
      JWT_ACCESS_SECRET: requiredVars.JWT_ACCESS_SECRET,
      JWT_REFRESH_SECRET: requiredVars.JWT_REFRESH_SECRET,
    };

    expect(() => validateEnv(config)).toThrow();
  });

  it('throws an Error when JWT_ACCESS_SECRET is missing', () => {
    const config = {
      DATABASE_URL: requiredVars.DATABASE_URL,
      JWT_REFRESH_SECRET: requiredVars.JWT_REFRESH_SECRET,
    };

    expect(() => validateEnv(config)).toThrow();
  });

  it('throws an Error when JWT_REFRESH_SECRET is missing', () => {
    const config = {
      DATABASE_URL: requiredVars.DATABASE_URL,
      JWT_ACCESS_SECRET: requiredVars.JWT_ACCESS_SECRET,
    };

    expect(() => validateEnv(config)).toThrow();
  });

  it('succeeds when only required vars are set and optional vars are omitted', () => {
    const result = validateEnv(requiredVars);

    expect(result.DATABASE_URL).toBe(requiredVars.DATABASE_URL);
    expect(result.JWT_ACCESS_SECRET).toBe(requiredVars.JWT_ACCESS_SECRET);
    expect(result.JWT_REFRESH_SECRET).toBe(requiredVars.JWT_REFRESH_SECRET);
    expect(result.CLOUDINARY_CLOUD_NAME).toBeUndefined();
    expect(result.CLOUDINARY_API_KEY).toBeUndefined();
    expect(result.CLOUDINARY_API_SECRET).toBeUndefined();
    expect(result.RESEND_API_KEY).toBeUndefined();
    expect(result.RESEND_FROM_EMAIL).toBeUndefined();
  });

  it('defaults PORT to 4000 and ALLOWED_ORIGINS to http://localhost:3000', () => {
    const result = validateEnv(requiredVars);

    expect(result.PORT).toBe(4000);
    expect(result.ALLOWED_ORIGINS).toBe('http://localhost:3000');
  });

  it('accepts explicit PORT, NODE_ENV, ALLOWED_ORIGINS, and optional vars', () => {
    const result = validateEnv({
      ...requiredVars,
      NODE_ENV: 'production',
      PORT: '5000',
      ALLOWED_ORIGINS: 'https://tripmate.app,https://admin.tripmate.app',
      CLOUDINARY_CLOUD_NAME: 'my-cloud',
      CLOUDINARY_API_KEY: 'key',
      CLOUDINARY_API_SECRET: 'secret',
      RESEND_API_KEY: 're_123',
      RESEND_FROM_EMAIL: 'noreply@tripmate.app',
    });

    expect(result.NODE_ENV).toBe('production');
    expect(result.PORT).toBe(5000);
    expect(result.ALLOWED_ORIGINS).toBe(
      'https://tripmate.app,https://admin.tripmate.app',
    );
    expect(result.CLOUDINARY_CLOUD_NAME).toBe('my-cloud');
    expect(result.RESEND_FROM_EMAIL).toBe('noreply@tripmate.app');
  });
});
