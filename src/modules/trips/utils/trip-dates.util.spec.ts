import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  enumerateDates,
  formatDateOnly,
  parseDateOnly,
} from './trip-dates.util.js';

describe('trip-dates.util', () => {
  it('parseDateOnly parses strict YYYY-MM-DD as UTC midnight Date', () => {
    const parsed = parseDateOnly('2026-12-30');
    expect(parsed.toISOString()).toBe('2026-12-30T00:00:00.000Z');
    expect(formatDateOnly(parsed)).toBe('2026-12-30');
  });

  it('parseDateOnly rejects malformed or impossible calendar dates', () => {
    expect(() => parseDateOnly('30-12-2026')).toThrow(BadRequestException);
    expect(() => parseDateOnly('2026-02-30')).toThrow(BadRequestException);
    expect(() => parseDateOnly('not-a-date')).toThrow(BadRequestException);
  });

  it('enumerateDates returns inclusive UTC dates and rejects end < start', () => {
    const dates = enumerateDates(
      parseDateOnly('2026-12-30'),
      parseDateOnly('2027-01-02'),
    );
    expect(dates.map(formatDateOnly)).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);

    expect(() =>
      enumerateDates(parseDateOnly('2026-12-31'), parseDateOnly('2026-12-30')),
    ).toThrow(BadRequestException);
  });
});
