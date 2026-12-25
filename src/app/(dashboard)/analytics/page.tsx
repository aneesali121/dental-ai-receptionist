import Link from 'next/link';
import { Badge, Card, CardHeader, PageHeader, Stat, buttonCls, cn } from '@/components/ui';
import { DemoState } from '@/components/demo-state';
import { DonutChart, HorizontalBars, TrendBars } from '@/components/charts';
import { getDataContext } from '@/lib/session';
import { addDays, dayKey, todayKey, zonedDateToUtc } from '@/lib/time';
import { Activity, Bot, CalendarCheck, MessagesSquare, UserRound } from 'lucide-react';

const RANGES = [7, 30, 90] as const;
const STATUS_LABEL: Record<string, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const sp = await searchParams;
  const ctx = await getDataContext();
  if (!ctx) return <><PageHeader title="Analytics" /><DemoState title="Analytics" /></>;

  const { supabase, clinic } = ctx;
  const tz = clinic.timezone;
  const days = (RANGES as readonly number[]).includes(Number(sp.days)) ? Number(sp.days) : 30;
  const today = todayKey(tz);
  const start = zonedDateToUtc(`${addDays(today, -(days - 1))}T00:00`, tz).toISOString();

  const [{ data: convs, error: convErr }, { data: appts, error: apptErr }] = await Promise.all([
    supabase.from('conversations').select('created_at, status, handler').gte('created_at', start).limit(20000),
    supabase.from('appointments').select('starts_at, status, services(name)').gte('starts_at', start).limit(20000),
  ]);
  const conversations = convs ?? [];
  const appointments = appts ?? [];

  const dayKeys = Array.from({ length: days }, (_, i) => addDays(today, i - (days - 1)));
  const convBy = new Map<string, number>();
  const apptBy = new Map<string, number>();
  for (const c of conversations) convBy.set(dayKey(c.created_at, tz), (convBy.get(dayKey(c.created_at, tz)) ?? 0) + 1);
  for (const a of appointments) apptBy.set(dayKey(a.starts_at, tz), (apptBy.get(dayKey(a.starts_at, tz)) ?? 0) + 1);
  const series = dayKeys.map((d) => ({
    label: `${d.slice(8)}/${d.slice(5, 7)}`,
    conversations: convBy.get(d) ?? 0,
    appointments: apptBy.get(d) ?? 0,
  }));

  const total = conversations.length;
  const human = conversations.filter((c) => c.handler === 'human').length;
  const ai = total - human;
  const resolved = conversations.filter((c) => c.status === 'resolved').length;
  const resolvedByAi = conversations.filter((c) => c.status === 'resolved' && c.handler === 'ai').length;
  const pct = (n: number, d: number) => (d === 0 ? '—' : `${Math.round((n / d) * 100)}%`);

  const statusCounts = Object.keys(STATUS_LABEL).map((k) => ({
    name: STATUS_LABEL[k],
    value: appointments.filter((a) => a.status === k).length,
  }));
  const serviceCounts = new Map<string, number>();
  for (const a of appointments) {
    const name = (a as any).services?.name ?? 'General visit';
    serviceCounts.set(name, (serviceCounts.get(name) ?? 0) + 1);
  }
  const services = [...serviceCounts.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 8);

  const firstError = convErr ?? apptErr;

  return (
    <>
      <PageHeader
        title="Analytics"
        description={`Last ${days} days · ${clinic.name}`}
        actions={
          <div className="flex gap-1 rounded-lg bg-white p-1 ring-1 ring-slate-200">
            {RANGES.map((r) => (
              <Link key={r} href={`/analytics?days=${r}`} className={cn('rounded-md px-3 py-1.5 text-sm', r === days ? 'bg-navy-800 text-white' : 'text-slate-600 hover:bg-slate-100')}>
                {r}d
              </Link>
            ))}
          </div>
        }
      />
      {firstError && <p className="mb-6 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">{firstError.message}</p>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Conversations" value={total} icon={MessagesSquare} />
        <Stat label="AI-handled" value={ai} hint={`${pct(ai, total)} of conversations`} icon={Bot} />
        <Stat label="Human handoff rate" value={pct(human, total)} hint={`${human} taken over by staff`} icon={UserRound} />
        <Stat label="Resolution rate" value={pct(resolved, total)} hint={`AI resolved ${pct(resolvedByAi, resolved)} of resolved`} icon={Activity} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Activity per day" description="Conversations and appointments" />
          <div className="p-4">
            <TrendBars data={series} series={[{ key: 'conversations', label: 'Conversations', color: '#2563EB' }, { key: 'appointments', label: 'Appointments', color: '#0F766E' }]} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Appointment status" description={`${appointments.length} appointments in range`} />
          <div className="p-4">
            <DonutChart data={statusCounts.filter((s) => s.value > 0)} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Most requested services" />
          <div className="p-4">
            <HorizontalBars data={services} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Handling split" description="Who answered the conversations" />
          <div className="p-4">
            <DonutChart data={[{ name: 'AI', value: ai }, { name: 'Human', value: human }]} />
          </div>
        </Card>
      </div>

      <p className="mt-6 flex items-center gap-2 text-xs text-slate-500">
        <CalendarCheck className="h-3.5 w-3.5" /> Figures are computed directly from your database. Nothing is estimated or sampled.
        <Badge>{days}-day window</Badge>
      </p>
    </>
  );
}
