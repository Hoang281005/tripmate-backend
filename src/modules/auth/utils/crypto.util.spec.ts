import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword } from './password.util.js';
import { generateOpaqueToken, hashToken } from './token.util.js';

describe('crypto utils', () => {
  describe('password.util', () => {
    it('produces unique salted hashes for the same password', async () => {
      const hashA = await hashPassword('StrongPass!123');
      const hashB = await hashPassword('StrongPass!123');

      expect(hashA).not.toBe(hashB);
      expect(hashA.split(':')).toHaveLength(2);
    });

    it('verifies correct password and rejects wrong or malformed hash', async () => {
      const stored = await hashPassword('StrongPass!123');

      await expect(verifyPassword('StrongPass!123', stored)).resolves.toBe(true);
      await expect(verifyPassword('WrongPass!123', stored)).resolves.toBe(false);
      await expect(verifyPassword('StrongPass!123', 'not-a-valid-hash')).resolves.toBe(false);
      await expect(verifyPassword('StrongPass!123', 'salt:badhex')).resolves.toBe(false);
    });
  });

  describe('token.util', () => {
    it('generates distinct URL-safe opaque tokens of length >= 32', () => {
      const tokenA = generateOpaqueToken();
      const tokenB = generateOpaqueToken();

      expect(tokenA).not.toBe(tokenB);
      expect(tokenA.length).toBeGreaterThanOrEqual(32);
      expect(tokenA).toMatch(/^[A-Za-z0-9_-]+$/);
    });

    it('hashes tokens deterministically with SHA-256 hex', () => {
      const digestA1 = hashToken('token-alpha');
      const digestA2 = hashToken('token-alpha');
      const digestB = hashToken('token-beta');

      expect(digestA1).toBe(digestA2);
      expect(digestA1).not.toBe(digestB);
      expect(digestA1).toMatch(/^[0-9a-f]{64}$/);
    });
  });
});
