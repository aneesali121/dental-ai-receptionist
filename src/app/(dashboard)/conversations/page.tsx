import Link from 'next/link';
import { History } from 'lucide-react';
import { Badge, Card, EmptyState, PageHeader, Notice, buttonCls, cn, inputCls } from '@/components/ui';
import { DemoState } from '@/components/demo-state';
import { getDataContext } from '@/lib/session';
import { formatDateTime } from '@/lib/time';

type SP = { status?: string; handler?: string };
const STATUSES = ['open', 'pending', 'resolved'];
const HANDLERS = ['ai', 'human'];

export default async function ConversationHistoryPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const ctx = await getDataContext();
  if (!ctx) return <><PageHeader title="Conversation History" /><DemoState title="Conversation History" /></>;

  const { supabase, clinic } = ctx;
  const tz = clinic.timezone;
  let query = supabase
    .from('conversations')
    .select('id, status, handler, created_at, last_message_at, patients(full_name), assignee:profiles!assigned_to(full_name), messages(count)')
    .order('last_message_at', { ascending: false })
    .limit(200);
  if (STATUSES.includes(sp.status ?? '')) query = query.eq('status', sp.status);
  if (HANDLERS.includes(sp.handler ?? '')) query = query.eq('handler', sp.handler);
  const { data, error } = await query;

  const filterLink = (overrides: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { status: sp.status, handler: sp.handler, ...overrides };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const qs = p.toString();
    return qs ? `/conversations?${qs}` : '/conversations';
  };

  return (
    <>
      <PageHeader title="Conversation History" description="Search and review every conversation. Open one to read the full transcript in the inbox." />
      {error && <Notice tone="red" title="Could not load conversations">{error.message}</Notice>}

      <div className="mb-4 flex flex-wrap gap-2">
        <FilterGroup label="Status" items={STATUSES} current={sp.status} build={(v) => filterLink({ status: v })} />
        <FilterGroup label="Handled by" items={HANDLERS} current={sp.handler} build={(v) => filterLink({ handler: v })} />
      </div>

      <Card>
        {(data ?? []).length === 0 ? (
          <EmptyState icon={History} title="No conversations match these filters" description="Clear the filters or wait for new visitor chats." />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Patient</th>
                  <th className="px-5 py-3 font-medium">Started</th>
                  <th className="px-5 py-3 font-medium">Last activity</th>
                  <th className="px-5 py-3 font-medium">Messages</th>
                  <th className="px-5 py-3 font-medium">Assigned</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Handled by</th>
                  <th className="px-5 py-3 font-medium"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data ?? []).map((c: any) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3 font-medium text-slate-900">{c.patients?.full_name ?? 'Website visitor'}</td>
                    <td className="px-5 py-3 text-slate-600">{formatDateTime(c.created_at, tz)}</td>
                    <td className="px-5 py-3 text-slate-600">{formatDateTime(c.last_message_at, tz)}</td>
                    <td className="px-5 py-3 text-slate-600">{c.messages?.[0]?.count ?? 0}</td>
                    <td className="px-5 py-3 text-slate-600">{c.assignee?.full_name ?? '—'}</td>
                    <td className="px-5 py-3"><Badge>{c.status}</Badge></td>
                    <td className="px-5 py-3"><Badge tone={c.handler === 'ai' ? 'teal' : 'slate'}>{c.handler === 'ai' ? 'AI' : 'Human'}</Badge></td>
                    <td className="px-5 py-3 text-right">
                      <Link href={`/inbox?c=${c.id}`} className={buttonCls('secondary', 'sm')}>Open transcript</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function FilterGroup({ label, items, current, build }: { label: string; items: string[]; current?: string; build: (v: string | undefined) => string }) {
  return (
    <div className="flex items-center gap-1 rounded-lg bg-white p-1 shadow-sm ring-1 ring-slate-200">
      <span className="px-2 text-xs text-slate-500">{label}</span>
      <Link href={build(undefined)} className={cn('rounded-md px-2.5 py-1 text-xs', !current ? 'bg-navy-800 text-white' : 'text-slate-600 hover:bg-slate-100')}>All</Link>
      {items.map((i) => (
        <Link key={i} href={build(i)} className={cn('rounded-md px-2.5 py-1 text-xs capitalize', current === i ? 'bg-navy-800 text-white' : 'text-slate-600 hover:bg-slate-100')}>
          {i === 'ai' ? 'AI' : i}
        </Link>
      ))}
    </div>
  );
}
