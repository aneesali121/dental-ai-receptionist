import Link from 'next/link';
import { Activity, Bot, CalendarCheck, CalendarClock, CheckCircle2, MessagesSquare, Users, XCircle } from 'lucide-react';
import { getDataContext } from '@/lib/session';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Stat, buttonCls } from '@/components/ui';
import { TrendBars } from '@/components/charts';
import { DemoState } from '@/components/demo-state';
import { addDays, dayKey, formatDateTime, todayKey, zonedDateToUtc } from '@/lib/time';

const OPEN_APPT = ['pending', 'confirmed'];
const conversationTone = { open: 'blue', pending: 'amber', resolved: 'green' } as const;

export default async function OverviewPage() {
  const ctx = await getDataContext();
  if (!ctx) return <><PageHeader title="Overview" /><DemoState title="Overview" /></>;

  const { supabase, clinic } = ctx;
  const tz = clinic.timezone;
  const today = todayKey(tz);
  const dayStart = zonedDateToUtc(`${today}T00:00`, tz).toISOString();
  const dayEnd = zonedDateToUtc(`${addDays(today, 1)}T00:00`, tz).toISOString();
  const seriesStart = zonedDateToUtc(`${addDays(today, -13)}T00:00`, tz).toISOString();
  const now = new Date().toISOString();

  const [
    totalConv,
    activeConv,
    totalPatients,
    todayAppts,
    upcomingCount,
    completed,
    cancelled,
    resolvedConv,
    resolvedAi,
    recentConv,
    upcoming,
    recentPatients,
    convRows,
    apptRows,
  ] = await Promise.all([
    supabase.from('conversations').select('id', { count: 'exact', head: true }),
    supabase.from('conversations').select('id', { count: 'exact', head: true }).in('status', ['open', 'pending']),
    supabase.from('patients').select('id', { count: 'exact', head: true }),
    supabase.from('appointments').select('id', { count: 'exact', head: true }).gte('starts_at', dayStart).lt('starts_at', dayEnd).in('status', OPEN_APPT),
    supabase.from('appointments').select('id', { count: 'exact', head: true }).gt('starts_at', now).in('status', OPEN_APPT),
    supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('status', 'completed'),
    supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('status', 'cancelled'),
    supabase.from('conversations').select('id', { count: 'exact', head: true }).eq('status', 'resolved'),
    supabase.from('conversations').select('id', { count: 'exact', head: true }).eq('status', 'resolved').eq('handler', 'ai'),
    supabase.from('conversations').select('id, status, handler, last_message_at, patients(full_name)').order('last_message_at', { ascending: false }).limit(5),
    supabase.from('appointments').select('id, starts_at, reference, status, patients(full_name), services(name)').gt('starts_at', now).in('status', OPEN_APPT).order('starts_at', { ascending: true }).limit(5),
    supabase.from('patients').select('id, full_name, created_at').order('created_at', { ascending: false }).limit(5),
    supabase.from('conversations').select('created_at').gte('created_at', seriesStart).limit(5000),
    supabase.from('appointments').select('starts_at').gte('starts_at', seriesStart).limit(5000),
  ]);

  const firstError = [totalConv, activeConv, totalPatients, todayAppts, recentConv, upcoming, convRows, apptRows]
    .map((r) => r.error)
    .find(Boolean);

  const count = (r: { count: number | null }) => r.count ?? 0;
  const resolvedTotal = count(resolvedConv);
  const aiRate = resolvedTotal > 0 ? `${Math.round((count(resolvedAi) / resolvedTotal) * 100)}%` : '—';

  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
  const convByDay = new Map<string, number>();
  const apptByDay = new Map<string, number>();
  for (const r of convRows.data ?? []) {
    const k = dayKey(r.created_at, tz);
    convByDay.set(k, (convByDay.get(k) ?? 0) + 1);
  }
  for (const r of apptRows.data ?? []) {
    const k = dayKey(r.starts_at, tz);
    apptByDay.set(k, (apptByDay.get(k) ?? 0) + 1);
  }
  const series = days.map((d) => ({
    label: `${d.slice(8)}/${d.slice(5, 7)}`,
    conversations: convByDay.get(d) ?? 0,
    appointments: apptByDay.get(d) ?? 0,
  }));

  return (
    <>
      <PageHeader
        title="Overview"
        description={`${clinic.name} · times shown in ${tz}`}
        actions={
          <>
            <Link href="/inbox" className={buttonCls('primary')}>Open inbox</Link>
            <Link href="/appointments" className={buttonCls('secondary')}>Appointments</Link>
            <Link href="/patients" className={buttonCls('secondary')}>Patients</Link>
          </>
        }
      />

      {firstError && (
        <p className="mb-6 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">Some figures failed to load: {firstError.message}</p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Total conversations" value={count(totalConv)} icon={MessagesSquare} />
        <Stat label="Active conversations" value={count(activeConv)} hint="Open or pending" icon={Activity} />
        <Stat label="Total patients" value={count(totalPatients)} icon={Users} />
        <Stat label="AI resolution rate" value={aiRate} hint="Resolved by AI ÷ all resolved" icon={Bot} />
        <Stat label="Today's appointments" value={count(todayAppts)} icon={CalendarCheck} />
        <Stat label="Upcoming appointments" value={count(upcomingCount)} icon={CalendarClock} />
        <Stat label="Completed appointments" value={count(completed)} icon={CheckCircle2} />
        <Stat label="Cancelled appointments" value={count(cancelled)} icon={XCircle} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Conversation volume" description="Last 14 days" />
          <div className="p-4">
            <TrendBars data={series} series={[{ key: 'conversations', label: 'Conversations', color: '#2563EB' }]} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Appointment activity" description="Last 14 days, by appointment start" />
          <div className="p-4">
            <TrendBars data={series} series={[{ key: 'appointments', label: 'Appointments', color: '#0F766E' }]} />
          </div>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader title="Recent conversations" />
          {(recentConv.data ?? []).length === 0 ? (
            <EmptyState icon={MessagesSquare} title="No conversations yet" description="They appear here when visitors message your website widget." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {(recentConv.data ?? []).map((c: any) => (
                <li key={c.id}>
                  <Link href={`/inbox?c=${c.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900">{c.patients?.full_name ?? 'Website visitor'}</p>
                      <p className="text-xs text-slate-500">{formatDateTime(c.last_message_at, tz)}</p>
                    </div>
                    <Badge tone={conversationTone[c.status as keyof typeof conversationTone] ?? 'slate'}>{c.status}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Upcoming appointments" />
          {(upcoming.data ?? []).length === 0 ? (
            <EmptyState icon={CalendarCheck} title="No upcoming appointments" description="Booked and pending appointments will show here." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {(upcoming.data ?? []).map((a: any) => (
                <li key={a.id} className="px-5 py-3">
                  <p className="text-sm font-medium text-slate-900">{a.patients?.full_name ?? 'Patient'}</p>
                  <p className="text-xs text-slate-500">
                    {formatDateTime(a.starts_at, tz)} · {a.services?.name ?? 'General visit'} · {a.reference}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Recent patients" />
          {(recentPatients.data ?? []).length === 0 ? (
            <EmptyState icon={Users} title="No patients yet" description="Add a patient or let the AI collect details from chats." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {(recentPatients.data ?? []).map((p: any) => (
                <li key={p.id}>
                  <Link href={`/patients/${p.id}`} className="flex items-center justify-between px-5 py-3 hover:bg-slate-50">
                    <span className="text-sm font-medium text-slate-900">{p.full_name}</span>
                    <span className="text-xs text-slate-500">{formatDateTime(p.created_at, tz)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
