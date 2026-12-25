import Link from 'next/link';
import { notFound } from 'next/navigation';
import { updatePatientAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Badge, Card, CardHeader, EmptyState, PageHeader, inputCls, labelCls, buttonCls } from '@/components/ui';
import { DemoState } from '@/components/demo-state';
import { getDataContext, canManage } from '@/lib/session';
import { formatDateTime } from '@/lib/time';
import { CalendarDays, MessagesSquare } from 'lucide-react';

export default async function PatientDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getDataContext();
  if (!ctx) return <><PageHeader title="Patient" /><DemoState title="Patient record" /></>;

  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, clinic, role } = ctx;
  const tz = clinic.timezone;
  const editable = canManage(role) || role === 'staff';

  const [{ data: patient }, { data: appts }, { data: convos }] = await Promise.all([
    supabase.from('patients').select('*').eq('id', id).maybeSingle(),
    supabase.from('appointments').select('id, reference, starts_at, status, services(name)').eq('patient_id', id).order('starts_at', { ascending: false }).limit(100),
    supabase.from('conversations').select('id, status, handler, last_message_at').eq('patient_id', id).order('last_message_at', { ascending: false }).limit(100),
  ]);
  if (!patient) notFound();

  return (
    <>
      <PageHeader title={patient.full_name} description={`Registered ${formatDateTime(patient.created_at, tz)}`} actions={<Link href="/patients" className={buttonCls('secondary')}>All patients</Link>} />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Card>
          <CardHeader title="Patient details" />
          <div className="p-5">
            {editable ? (
              <ActionForm action={updatePatientAction} submitLabel="Save details" className="space-y-4">
                <input type="hidden" name="id" value={patient.id} />
                <div>
                  <label className={labelCls} htmlFor="full_name">Full name</label>
                  <input id="full_name" name="full_name" defaultValue={patient.full_name} required className={inputCls} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className={labelCls} htmlFor="email">Email</label>
                    <input id="email" name="email" type="email" defaultValue={patient.email ?? ''} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="phone">Phone</label>
                    <input id="phone" name="phone" defaultValue={patient.phone ?? ''} className={inputCls} />
                  </div>
                </div>
                <div>
                  <label className={labelCls} htmlFor="notes">Patient notes</label>
                  <textarea id="notes" name="notes" rows={4} defaultValue={patient.notes ?? ''} className={inputCls} />
                </div>
              </ActionForm>
            ) : (
              <dl className="space-y-3 text-sm">
                <div><dt className="text-xs text-slate-500">Email</dt><dd>{patient.email ?? '—'}</dd></div>
                <div><dt className="text-xs text-slate-500">Phone</dt><dd>{patient.phone ?? '—'}</dd></div>
                <div><dt className="text-xs text-slate-500">Notes</dt><dd className="whitespace-pre-wrap">{patient.notes ?? '—'}</dd></div>
              </dl>
            )}
          </div>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Appointments" description={`${(appts ?? []).length} on record`} />
            {(appts ?? []).length === 0 ? (
              <EmptyState icon={CalendarDays} title="No appointments" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {(appts ?? []).map((a: any) => (
                  <li key={a.id} className="flex items-center justify-between px-5 py-3 text-sm">
                    <div>
                      <p className="font-medium text-slate-900">{a.services?.name ?? 'General visit'}</p>
                      <p className="text-xs text-slate-500">{formatDateTime(a.starts_at, tz)} · {a.reference}</p>
                    </div>
                    <Badge>{a.status.replace('_', '-')}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Conversations" />
            {(convos ?? []).length === 0 ? (
              <EmptyState icon={MessagesSquare} title="No conversations" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {(convos ?? []).map((c: any) => (
                  <li key={c.id}>
                    <Link href={`/inbox?c=${c.id}`} className="flex items-center justify-between px-5 py-3 text-sm hover:bg-slate-50">
                      <span className="text-slate-900">{formatDateTime(c.last_message_at, tz)}</span>
                      <span className="flex gap-1.5">
                        <Badge>{c.status}</Badge>
                        <Badge tone={c.handler === 'ai' ? 'teal' : 'slate'}>{c.handler === 'ai' ? 'AI' : 'Human'}</Badge>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
