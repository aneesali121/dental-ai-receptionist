/**
 * Clinic-local time helpers. Clinic wall-clock times are converted to UTC
 * using the clinic's IANA timezone, so bookings land at the right instant.
 */

type Parts = { y: number; mo: number; d: number; h: number; mi: number; s: number };

const pad = (n: number) => String(n).padStart(2, '0');

function partsOf(date: Date, tz: string): Parts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { y: get('year'), mo: get('month'), d: get('day'), h: get('hour'), mi: get('minute'), s: get('second') };
}

function tzOffsetMs(date: Date, tz: string): number {
  const p = partsOf(date, tz);
  const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  return asUtc - (date.getTime() - date.getMilliseconds());
}

/** Convert "YYYY-MM-DDTHH:mm" wall-clock time in `tz` to a UTC Date. */
export function zonedDateToUtc(local: string, tz: string): Date {
  const [datePart, timePart = '00:00'] = local.split('T');
  const [y, mo, d] = datePart.split('-').map(Number);
  const [h, mi] = timePart.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const offset = tzOffsetMs(new Date(wall), tz);
  let utc = wall - offset;
  const corrected = tzOffsetMs(new Date(utc), tz);
  if (corrected !== offset) utc = wall - corrected;
  return new Date(utc);
}

/** Format an instant as "YYYY-MM-DDTHH:mm" in `tz` (for datetime-local inputs). */
export function toZonedInput(value: string | Date, tz: string): string {
  const p = partsOf(new Date(value), tz);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}

/** "YYYY-MM-DD" for an instant in `tz`. */
export function dayKey(value: string | Date, tz: string): string {
  const p = partsOf(new Date(value), tz);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
}

export function todayKey(tz: string): string {
  return dayKey(new Date(), tz);
}

export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Weekday index for a "YYYY-MM-DD" key, Monday = 0. */
export function mondayIndex(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function formatDateTime(value: string | Date | null | undefined, tz: string): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export function formatTime(value: string | Date | null | undefined, tz: string): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

export function formatDay(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
