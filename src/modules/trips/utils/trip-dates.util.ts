import { BadRequestException } from '@nestjs/common';

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_TRIP_DAYS = 365;

export function parseDateOnly(dateStr: string): Date {
  const match = DATE_ONLY_REGEX.exec(dateStr.trim());
  if (!match) {
    throw new BadRequestException(
      `Invalid date format "${dateStr}". Expected YYYY-MM-DD`,
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new BadRequestException(`Invalid calendar date "${dateStr}"`);
  }
  return date;
}

export function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function enumerateDates(start: Date, end: Date): Date[] {
  const startMs = Date.UTC(
    start.getUTCFullYear(),
    start.getUTCMonth(),
    start.getUTCDate(),
  );
  const endMs = Date.UTC(
    end.getUTCFullYear(),
    end.getUTCMonth(),
    end.getUTCDate(),
  );
  if (endMs < startMs) {
    throw new BadRequestException('endDate must be on or after startDate');
  }
  const dayCount = Math.floor((endMs - startMs) / MS_PER_DAY) + 1;
  if (dayCount > MAX_TRIP_DAYS) {
    throw new BadRequestException(
      `Trip duration cannot exceed ${MAX_TRIP_DAYS} days`,
    );
  }
  const dates: Date[] = [];
  for (let i = 0; i < dayCount; i += 1) {
    dates.push(new Date(startMs + i * MS_PER_DAY));
  }
  return dates;
}
