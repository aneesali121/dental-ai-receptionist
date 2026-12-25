import Link from 'next/link';
import { CalendarDays } from 'lucide-react';
import {
  createAppointmentAction,
  rescheduleAppointmentAction,
  updateAppointmentStatus,
} from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Badge, Card, CardHeader, EmptyState, Notice, PageHeader, buttonCls, cn, inputCls, labelCls } from '@/components/ui';
import { DemoState } from '@/components/demo-state';
import { getDataContext, canManage } from '@/lib/session';
import { addDays, dayKey, formatDateTime, formatTime, mondayIndex, todayKey, toZonedInput, zonedDateToUtc } from '@/lib/time';

type SP = { range?: string; date?: string; status?: string };
const RANGES = ['day', 'week', 'month'] as const;
const STATUSES = ['pending', 'confirmed', 'completed', 'cancelled', 'no_show'] as const;
const statusTone = { pending: 'amber', confirmed: 'blue', completed: 'green', cancelled: 'red', no_show: 'slate' } as const;
const pad = (n: number) => String(n).padStart(2, '0');

export default async function AppointmentsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const ctx = await getDataContext();
  if (!ctx) return <><PageHeader title="Appointments" /><DemoState title="Appointments" /></>;

  const { supabase, clinic, role } = ctx;
  const tz = clinic.timezone;
  const editable = canManage(role);
  const range = (RANGES as readonly string[]).includes(sp.range ?? '') ? (sp.range as (typeof RANGES)[number]) : 'week';
  const base = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? '') ? (sp.date as string) : todayKey(tz);
  const status = (STATUSES as readonly string[]).includes(sp.status ?? '') ? sp.status : undefined;

  let startKey: string;
  let endKey: string;
  if (range === 'day') {
    startKey = base;
    endKey = addDays(base, 1);
  } else if (range === 'week') {
    startKey = addDays(base, -mondayIndex(base));
    endKey = addDays(startKey, 7);
  } else {
    const [y, m] = base.split('-').map(Number);
    startKey = `${y}-${pad(m)}-01`;
    endKey = m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`;
  }

  let query = supabase
    .from('appointments')
    .select('id, reference, starts_at, ends_at, status, notes, patients(id, full_name), services(name)')
    .gte('starts_at', zonedDateToUtc(`${startKey}T00:00`, tz).toISOString())
    .lt('starts_at', zonedDateToUtc(`${endKey}T00:00`, tz).toISOString())
    .order('starts_at', { ascending: true })
    .limit(500);
  if (status) query = query.eq('status', status);

  const [{ data: appts, error }, { data: patients }, { data: services }] = await Promise.all([
    query,
    editable ? supabase.from('patients').select('id, full_name').order('full_name').limit(500) : Promise.resolve({ data: [] as any[] }),
    supabase.from('services').select('id, name, duration_minutes').eq('active', true).order('name'),
  ]);
  const list = appts ?? [];

  // Month grid: appointment counts per day.
  const countsByDay = new Map<string, number>();
  for (const a of list) {
    const k = dayKey(a.starts_at, tz);
    countsByDay.set(k, (countsByDay.get(k) ?? 0) + 1);
  }
  const daysInMonth = Math.round((Date.parse(endKey) - Date.parse(startKey)) / 86_400_000);
  const monthDays = Array.from({ length: daysInMonth }, (_, i) => addDays(startKey, i));
  const leading = mondayIndex(startKey);

  const grouped = new Map<string, any[]>();
  for (const a of list) {
    const k = dayKey(a.starts_at, tz);
    grouped.set(k, [...(grouped.get(k) ?? []), a]);
  }

  const navParams = (overrides: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { range, date: base, status, ...overrides };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return `/appointments?${p.toString()}`;
  };

  // Previous / next period.
  const step = range === 'day' ? 1 : range === 'week' ? 7 : 31;
  const prevDate = range === 'month' ? `${startKey.slice(0, 7)}-01` : addDays(base, -step);
  const nextDate = range === 'month' ? addDays(endKey, 0) : addDays(base, step);

  return (
    <>
      <PageHeader
        title="Appointments"
        description={`Times are in the clinic timezone (${tz}). Overlapping bookings are blocked by the database.`}
      />

      {error && <Notice tone="red" title="Could not load appointments">{error.message}</Notice>}

      <Card className="mb-6 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
            {RANGES.map((r) => (
              <Link
                key={r}
                href={navParams({ range: r, date: base })}
                className={cn('rounded-md px-3 py-1.5 text-sm capitalize', r === range ? 'bg-white font-medium text-slate-900 shadow-sm' : 'text-slate-600')}
              >
                {r}
              </Link>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Link href={navParams({ date: prevDate })} className={buttonCls('secondary', 'sm')}>← Prev</Link>
            <Link href={navParams({ date: todayKey(tz) })} className={buttonCls('secondary', 'sm')}>Today</Link>
            <Link href={navParams({ date: nextDate })} className={buttonCls('secondary', 'sm')}>Next →</Link>
          </div>
          <form method="get" className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="range" value={range} />
            <select name="status" defaultValue={status ?? ''} className={cn(inputCls, 'w-40')} aria-label="Filter by status">
              <option value="">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>{s.replace('_', '-')}</option>
              ))}
            </select>
            <input type="hidden" name="date" value={base} />
            <button type="submit" className={buttonCls('secondary', 'sm')}>Apply</button>
          </form>
        </div>
        <p className="mt-3 text-sm font-medium text-slate-700">
          {range === 'month'
            ? new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${startKey}T00:00:00Z`))
            : `${startKey} → ${addDays(endKey, -1)}`}
        </p>
      </Card>

      {range === 'month' && (
        <Card className="mb-6 p-4">
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-slate-500">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
              <div key={d} className="py-1">{d}</div>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {Array.from({ length: leading }).map((_, i) => <div key={`pad-${i}`} />)}
            {monthDays.map((d) => {
              const n = countsByDay.get(d) ?? 0;
              return (
                <Link
                  key={d}
                  href={navParams({ range: 'day', date: d })}
                  className={cn('flex min-h-[64px] flex-col rounded-lg border p-2 text-left transition hover:border-teal-400', d === todayKey(tz) ? 'border-teal-500 bg-teal-50/40' : 'border-slate-200')}
                >
                  <span className="text-xs font-medium text-slate-700">{Number(d.slice(8))}</span>
                  {n > 0 && <span className="mt-auto inline-flex w-fit rounded-full bg-navy-800 px-2 py-0.5 text-[11px] font-medium text-white">{n}</span>}
                </Link>
              );
            })}
          </div>
        </Card>
      )}

      {editable && (
        <details className="group mb-6 rounded-2xl border border-slate-200 bg-white shadow-sm">
          <summary className="cursor-pointer list-none px-5 py-4 text-sm font-semibold text-slate-900 marker:hidden">
            <span className="group-open:hidden">+ New appointment</span>
            <span className="hidden group-open:inline">Close</span>
          </summary>
          <div className="border-t border-slate-100 px-5 pb-5 pt-4">
            {(patients ?? []).length === 0 ? (
              <EmptyState icon={CalendarDays} title="Add a patient first" description="Appointments need a patient record.">
                <Link href="/patients" className={buttonCls('primary')}>Go to patients</Link>
              </EmptyState>
            ) : (
              <ActionForm action={createAppointmentAction} submitLabel="Book appointment" pendingLabel="Booking…" resetOnSuccess>
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <label className={labelCls} htmlFor="patient_id">Patient</label>
                    <select id="patient_id" name="patient_id" required className={inputCls} defaultValue="">
                      <option value="" disabled>Select patient</option>
                      {(patients ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="service_id">Service</label>
                    <select id="service_id" name="service_id" className={inputCls} defaultValue="">
                      <option value="">General visit (30 min)</option>
                      {(services ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name} ({s.duration_minutes} min)</option>)}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="starts_local">Start (clinic time)</label>
                    <input id="starts_local" name="starts_local" type="datetime-local" required className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="notes">Notes</label>
                    <input id="notes" name="notes" className={inputCls} placeholder="Optional" />
                  </div>
                </div>
              </ActionForm>
            )}
          </div>
        </details>
      )}

      <div className="space-y-6">
        {list.length === 0 ? (
          <Card>
            <EmptyState icon={CalendarDays} title="No appointments in this period" description="Booked appointments from chat and staff bookings appear here." />
          </Card>
        ) : (
          [...grouped.entries()].map(([day, items]) => (
            <Card key={day}>
              <CardHeader title={`${day}`} description={`${items.length} appointment${items.length === 1 ? '' : 's'}`} />
              <ul className="divide-y divide-slate-100">
                {items.map((a: any) => (
                  <li key={a.id} className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900">
                        {formatTime(a.starts_at, tz)}–{formatTime(a.ends_at, tz)} · {a.patients?.full_name ?? 'Patient'}
                      </p>
                      <p className="text-xs text-slate-500">
                        {a.services?.name ?? 'General visit'} · {a.reference}
                        {a.notes ? ` · ${a.notes}` : ''}
                      </p>
                      {a.patients?.id && (
                        <Link href={`/patients/${a.patients.id}`} className="text-xs text-teal-700 hover:underline">View patient</Link>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={statusTone[a.status as keyof typeof statusTone]}>{a.status.replace('_', '-')}</Badge>
                      {editable && (
                        <>
                          {a.status === 'pending' && <StatusButton id={a.id} status="confirmed" label="Confirm" />}
                          {(a.status === 'pending' || a.status === 'confirmed') && <StatusButton id={a.id} status="completed" label="Complete" />}
                          {(a.status === 'pending' || a.status === 'confirmed') && <StatusButton id={a.id} status="no_show" label="No-show" />}
                          {(a.status === 'pending' || a.status === 'confirmed') && <StatusButton id={a.id} status="cancelled" label="Cancel" danger />}
                          {(a.status === 'cancelled' || a.status === 'no_show') && <StatusButton id={a.id} status="confirmed" label="Reinstate" />}
                        </>
                      )}
                    </div>
                    {editable && (a.status === 'pending' || a.status === 'confirmed') && (
                      <details className="w-full lg:w-auto">
                        <summary className="cursor-pointer text-xs font-medium text-teal-700">Reschedule</summary>
                        <div className="mt-3 w-full min-w-[280px] rounded-lg bg-slate-50 p-3">
                          <ActionForm action={rescheduleAppointmentAction} submitLabel="Save new time" pendingLabel="Saving…">
                            <input type="hidden" name="id" value={a.id} />
                            <input type="hidden" name="duration_minutes" value={Math.round((Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60000)} />
                            <label className={labelCls} htmlFor={`resched-${a.id}`}>New start (clinic time)</label>
                            <input id={`resched-${a.id}`} name="starts_local" type="datetime-local" required defaultValue={toZonedInput(a.starts_at, tz)} className={inputCls} />
                          </ActionForm>
                        </div>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ))
        )}
      </div>
    </>
  );
}

function StatusButton({ id, status, label, danger }: { id: string; status: string; label: string; danger?: boolean }) {
  return (
    <form action={updateAppointmentStatus}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <button type="submit" className={buttonCls(danger ? 'danger' : 'secondary', 'sm')}>{label}</button>
    </form>
  );
}
