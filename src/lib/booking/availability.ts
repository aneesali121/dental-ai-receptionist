import type { AdminClient } from '@/lib/supabase/admin';
import { addDays, mondayIndex, todayKey, zonedDateToUtc } from '@/lib/time';

export const WEEK_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const WEEK_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const SLOT_STEP_MINUTES = 30;
export const MAX_DAYS_AHEAD = 120;
const LEAD_TIME_MS = 60 * 60_000;

export type OpeningHours = Partial<Record<(typeof WEEK_KEYS)[number], string | null>> | null | undefined;

export function parseWindow(value: string | null | undefined): { open: number; close: number } | null {
  if (!value) return null;
  const m = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const open = Number(m[1]) * 60 + Number(m[2]);
  const close = Number(m[3]) * 60 + Number(m[4]);
  return close > open ? { open, close } : null;
}

export function hoursForDate(dateKey: string, hours: OpeningHours) {
  return parseWindow(hours?.[WEEK_KEYS[mondayIndex(dateKey)]] ?? null);
}

export function hhmm(totalMinutes: number): string {
  const h = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const m = String(totalMinutes % 60).padStart(2, '0');
  return `${h}:${m}`;
}

export function formatHours(hours: OpeningHours): string {
  return WEEK_KEYS.map((k, i) => {
    const w = hours?.[k];
    return `${WEEK_LABELS[i]} ${w ? w.replace('-', '–') : 'closed'}`;
  }).join(', ');
}

/**
 * Returns free start times (clinic-local "HH:mm") for a date, for a service of `durationMinutes`.
 * A slot is free if it sits inside opening hours, is not in the lead-time window, and overlaps no
 * active (pending/confirmed) appointment. The database exclusion constraint is the final guard.
 */
export async function getAvailableSlots(
  admin: AdminClient,
  clinic: { id: string; timezone: string; opening_hours: OpeningHours },
  dateKey: string,
  durationMinutes: number,
  excludeAppointmentId?: string,
): Promise<string[]> {
  const tz = clinic.timezone;
  const today = todayKey(tz);
  if (dateKey < today || dateKey > addDays(today, MAX_DAYS_AHEAD)) return [];
  const win = hoursForDate(dateKey, clinic.opening_hours);
  if (!win) return [];

  const dayStart = zonedDateToUtc(`${dateKey}T00:00`, tz);
  const dayEnd = zonedDateToUtc(`${addDays(dateKey, 1)}T00:00`, tz);

  let query = admin
    .from('appointments')
    .select('id, starts_at, ends_at')
    .eq('clinic_id', clinic.id)
    .in('status', ['pending', 'confirmed'])
    .lt('starts_at', dayEnd.toISOString())
    .gt('ends_at', dayStart.toISOString());
  if (excludeAppointmentId) query = query.neq('id', excludeAppointmentId);

  const { data, error } = await query;
  if (error) throw error;

  const busy = (data ?? []).map((a: { starts_at: string; ends_at: string }) => [Date.parse(a.starts_at), Date.parse(a.ends_at)] as const);
  const earliest = Date.now() + LEAD_TIME_MS;
  const slots: string[] = [];

  for (let m = win.open; m + durationMinutes <= win.close; m += SLOT_STEP_MINUTES) {
    const start = zonedDateToUtc(`${dateKey}T${hhmm(m)}`, tz).getTime();
    const end = start + durationMinutes * 60_000;
    if (start < earliest) continue;
    if (busy.some(([s, e]) => start < e && end > s)) continue;
    slots.push(hhmm(m));
  }
  return slots;
}
