import Link from 'next/link';
import { MessagesSquare } from 'lucide-react';
import {
  addInternalNote,
  markConversationRead,
  sendMessageAction,
  setConversationHandler,
  setConversationStatus,
} from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Badge, Card, CardHeader, EmptyState, Notice, PageHeader, buttonCls, cn, inputCls, labelCls } from '@/components/ui';
import { DemoState } from '@/components/demo-state';
import { getDataContext } from '@/lib/session';
import { formatDateTime, formatTime } from '@/lib/time';

type SP = { c?: string; status?: string; q?: string };
const STATUSES = ['open', 'pending', 'resolved'] as const;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const statusTone = { open: 'blue', pending: 'amber', resolved: 'green' } as const;

export default async function InboxPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const ctx = await getDataContext();
  if (!ctx) return <><PageHeader title="Live Chat Inbox" /><DemoState title="Live Chat Inbox" /></>;

  const { supabase, clinic } = ctx;
  const tz = clinic.timezone;
  const statusFilter = STATUSES.find((s) => s === sp.status);

  let listQuery = supabase
    .from('conversations')
    .select('id, status, handler, last_message_at, unread_count, visitor_name, patients(id, full_name), assignee:profiles!assigned_to(full_name)')
    .order('last_message_at', { ascending: false })
    .limit(100);
  if (statusFilter) listQuery = listQuery.eq('status', statusFilter);
  if (sp.q?.trim()) {
    const term = sp.q.trim().replace(/[%_,()]/g, '');
    const { data: matches } = await supabase.from('patients').select('id').ilike('full_name', `%${term}%`).limit(200);
    const ids = (matches ?? []).map((m) => m.id);
    listQuery = listQuery.in('patient_id', ids.length ? ids : [NIL_UUID]);
  }
  const { data: conversations, error: listError } = await listQuery;
  const list = conversations ?? [];

  // Latest message preview for each listed conversation (one query, first row per conversation).
  const previews = new Map<string, string>();
  if (list.length) {
    const { data: recent } = await supabase
      .from('messages')
      .select('conversation_id, body, sender')
      .in('conversation_id', list.map((c) => c.id))
      .order('created_at', { ascending: false })
      .limit(1000);
    for (const m of recent ?? []) {
      if (!previews.has(m.conversation_id)) previews.set(m.conversation_id, m.body);
    }
  }

  const selectedId = sp.c ?? list[0]?.id;
  let selected: any = null;
  let messages: any[] = [];
  let notes: any[] = [];
  let appointments: any[] = [];

  if (selectedId) {
    const [c, m, n] = await Promise.all([
      supabase
        .from('conversations')
        .select('id, status, handler, patient_id, visitor_name, patients(id, full_name, email, phone), assignee:profiles!assigned_to(full_name)')
        .eq('id', selectedId)
        .maybeSingle(),
      supabase
        .from('messages')
        .select('id, sender, body, created_at, author:profiles!sender_user_id(full_name)')
        .eq('conversation_id', selectedId)
        .order('created_at', { ascending: true })
        .limit(300),
      supabase
        .from('internal_notes')
        .select('id, body, created_at, source, author:profiles!author_id(full_name)')
        .eq('conversation_id', selectedId)
        .order('created_at', { ascending: false })
        .limit(50),
    ]);
    selected = c.data;
    messages = m.data ?? [];
    notes = n.data ?? [];
    if (selected?.patient_id) {
      const { data } = await supabase
        .from('appointments')
        .select('id, reference, starts_at, status, services(name)')
        .eq('patient_id', selected.patient_id)
        .order('starts_at', { ascending: false })
        .limit(8);
      appointments = data ?? [];
    }
  }

  const { data: ai } = await supabase.from('ai_settings').select('enabled').maybeSingle();
  const aiEnabled = ai?.enabled ?? true;

  return (
    <>
      <PageHeader
        title="Live Chat Inbox"
        description="Website conversations. When staff reply, the AI stops until you turn it back on."
      />

      {listError && <Notice tone="red" title="Could not load conversations">{listError.message}</Notice>}

      <div className="grid gap-4 xl:h-[calc(100vh-12rem)] xl:min-h-[560px] xl:grid-cols-[300px_minmax(0,1fr)_300px]">
        {/* Conversation list */}
        <Card className="flex min-h-[420px] flex-col overflow-hidden xl:min-h-0">
          <form method="get" className="flex gap-2 border-b border-slate-100 p-3">
            <input name="q" defaultValue={sp.q ?? ''} placeholder="Search patient" className={inputCls} aria-label="Search patients" />
            <select name="status" defaultValue={statusFilter ?? ''} className={cn(inputCls, 'w-28 shrink-0')} aria-label="Filter by status">
              <option value="">All</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>
              ))}
            </select>
            <button type="submit" className={buttonCls('secondary', 'sm')}>Go</button>
          </form>
          <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto">
            {list.length === 0 ? (
              <li>
                <EmptyState icon={MessagesSquare} title="No conversations" description="Visitor chats from your website widget will appear here in real time." />
              </li>
            ) : (
              list.map((c: any) => {
                const active = c.id === selectedId;
                return (
                  <li key={c.id}>
                    <Link
                      href={`/inbox?c=${c.id}${statusFilter ? `&status=${statusFilter}` : ''}`}
                      className={cn('block px-4 py-3 transition hover:bg-slate-50', active && 'bg-teal-50/60')}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-medium text-slate-900">{c.patients?.full_name ?? c.visitor_name ?? 'Website visitor'}</p>
                        {c.unread_count > 0 && (
                          <span className="rounded-full bg-teal-600 px-1.5 text-[10px] font-semibold text-white">{c.unread_count}</span>
                        )}
                      </div>
                      <p className="mt-0.5 line-clamp-1 text-xs text-slate-500">{previews.get(c.id) ?? 'No messages yet'}</p>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="flex gap-1.5">
                          <Badge tone={statusTone[c.status as keyof typeof statusTone]}>{c.status}</Badge>
                          <Badge tone={c.handler === 'ai' ? 'teal' : 'slate'}>{c.handler === 'ai' ? 'AI' : 'Human'}</Badge>
                        </div>
                        <span className="text-[11px] text-slate-400">{formatTime(c.last_message_at, tz)}</span>
                      </div>
                    </Link>
                  </li>
                );
              })
            )}
          </ul>
        </Card>

        {/* Chat panel */}
        <Card className="flex min-h-[520px] flex-col overflow-hidden xl:min-h-0">
          {!selected ? (
            <EmptyState icon={MessagesSquare} title="Select a conversation" description="Choose a conversation from the list to read and reply." />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-900">{selected.patients?.full_name ?? selected.visitor_name ?? 'Website visitor'}</p>
                  <p className="text-xs text-slate-500">
                    {selected.assignee?.full_name ? `Assigned to ${selected.assignee.full_name}` : 'Unassigned'} ·{' '}
                    <Badge tone={selected.handler === 'ai' ? 'teal' : 'slate'}>{selected.handler === 'ai' ? 'AI handling' : 'Human handling'}</Badge>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selected.handler === 'ai' ? (
                    <form action={setConversationHandler}>
                      <input type="hidden" name="id" value={selected.id} />
                      <input type="hidden" name="handler" value="human" />
                      <button type="submit" className={buttonCls('primary', 'sm')}>Take over</button>
                    </form>
                  ) : (
                    <form action={setConversationHandler}>
                      <input type="hidden" name="id" value={selected.id} />
                      <input type="hidden" name="handler" value="ai" />
                      <button type="submit" className={buttonCls('secondary', 'sm')}>Return to AI</button>
                    </form>
                  )}
                  {STATUSES.filter((s) => s !== selected.status).map((s) => (
                    <form key={s} action={setConversationStatus}>
                      <input type="hidden" name="id" value={selected.id} />
                      <input type="hidden" name="status" value={s} />
                      <button type="submit" className={buttonCls('secondary', 'sm')}>Mark {s}</button>
                    </form>
                  ))}
                  <form action={markConversationRead}>
                    <input type="hidden" name="id" value={selected.id} />
                    <button type="submit" className={buttonCls('ghost', 'sm')}>Mark read</button>
                  </form>
                </div>
              </div>

              {selected.handler === 'ai' && !aiEnabled && (
                <p className="bg-amber-50 px-5 py-2 text-xs text-amber-900">AI replies are turned off for this clinic in AI Configuration.</p>
              )}

              <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/60 px-5 py-4">
                {messages.length === 0 ? (
                  <p className="py-10 text-center text-sm text-slate-500">No messages in this conversation yet.</p>
                ) : (
                  messages.map((m) => {
                    const fromStaff = m.sender === 'staff';
                    const label = m.sender === 'patient' ? 'Patient' : m.sender === 'ai' ? 'AI receptionist' : m.sender === 'staff' ? (m.author?.full_name ?? 'Staff') : 'System';
                    return (
                      <div key={m.id} className={cn('flex', fromStaff ? 'justify-end' : 'justify-start')}>
                        <div className={cn('max-w-[78%] rounded-2xl px-4 py-2.5 text-sm shadow-sm', fromStaff ? 'bg-navy-800 text-white' : 'bg-white text-slate-800 ring-1 ring-slate-200')}>
                          <p className={cn('mb-0.5 text-[11px] font-medium', fromStaff ? 'text-teal-200' : 'text-slate-500')}>
                            {label} · {formatTime(m.created_at, tz)}
                          </p>
                          <p className="whitespace-pre-wrap break-words">{m.body}</p>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="border-t border-slate-100 p-4">
                <ActionForm action={sendMessageAction} submitLabel="Send reply" pendingLabel="Sending…" resetOnSuccess>
                  <input type="hidden" name="conversationId" value={selected.id} />
                  <label className={labelCls} htmlFor="body">Reply to patient</label>
                  <textarea id="body" name="body" rows={3} maxLength={2000} required placeholder="Type a reply. Sending it hands the conversation to you." className={inputCls} />
                </ActionForm>
              </div>
            </>
          )}
        </Card>

        {/* Details */}
        <Card className="overflow-y-auto">
          {!selected ? (
            <EmptyState icon={MessagesSquare} title="No conversation selected" />
          ) : (
            <div className="divide-y divide-slate-100">
              <div className="px-5 py-4">
                <CardHeader title="Patient" />
                <dl className="mt-3 space-y-2 text-sm">
                  <div><dt className="text-xs text-slate-500">Name</dt><dd className="text-slate-900">{selected.patients?.full_name ?? selected.visitor_name ?? 'Not captured yet'}</dd></div>
                  <div><dt className="text-xs text-slate-500">Email</dt><dd className="text-slate-900">{selected.patients?.email ?? '—'}</dd></div>
                  <div><dt className="text-xs text-slate-500">Phone</dt><dd className="text-slate-900">{selected.patients?.phone ?? '—'}</dd></div>
                </dl>
                {selected.patients?.id && (
                  <Link href={`/patients/${selected.patients.id}`} className="mt-3 inline-block text-sm font-medium text-teal-700 hover:underline">
                    Open patient record
                  </Link>
                )}
              </div>

              <div className="px-5 py-4">
                <CardHeader title="Appointments" />
                {appointments.length === 0 ? (
                  <p className="mt-3 text-sm text-slate-500">No appointments for this patient.</p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {appointments.map((a) => (
                      <li key={a.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-slate-900">{a.services?.name ?? 'General visit'}</span>
                          <Badge tone={a.status === 'cancelled' ? 'red' : a.status === 'completed' ? 'green' : 'blue'}>{a.status}</Badge>
                        </div>
                        <p className="mt-1 text-slate-500">{formatDateTime(a.starts_at, tz)} · {a.reference}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="px-5 py-4">
                <CardHeader title="Internal notes" description="Visible to staff only" />
                <ActionForm action={addInternalNote} submitLabel="Add note" pendingLabel="Saving…" resetOnSuccess className="mt-3">
                  <input type="hidden" name="conversationId" value={selected.id} />
                  <textarea name="body" rows={2} maxLength={2000} required placeholder="Add a note for your team" className={inputCls} aria-label="Internal note" />
                </ActionForm>
                <ul className="mt-4 space-y-3">
                  {notes.map((n) => (
                    <li key={n.id} className="rounded-lg bg-amber-50/70 p-3 text-xs text-slate-700">
                      <p className="whitespace-pre-wrap">{n.body}</p>
                      <p className="mt-1 text-[11px] text-slate-500">{n.author?.full_name ?? (n.source === 'ai' ? 'AI receptionist' : 'Staff')} · {formatDateTime(n.created_at, tz)}</p>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
