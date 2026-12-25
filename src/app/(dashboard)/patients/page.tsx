import Link from 'next/link';
import { Users } from 'lucide-react';
import { createPatientAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Card, EmptyState, PageHeader, buttonCls, inputCls, labelCls } from '@/components/ui';
import { DemoState } from '@/components/demo-state';
import { getDataContext, canManage } from '@/lib/session';
import { formatDateTime } from '@/lib/time';

export default async function PatientsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const sp = await searchParams;
  const ctx = await getDataContext();
  if (!ctx) return <><PageHeader title="Patients" /><DemoState title="Patients" /></>;

  const { supabase, clinic, role } = ctx;
  let query = supabase.from('patients').select('id, full_name, email, phone, created_at').order('created_at', { ascending: false }).limit(200);
  const term = sp.q?.trim().replace(/[%_,()]/g, '');
  if (term) query = query.or(`full_name.ilike.%${term}%,email.ilike.%${term}%,phone.ilike.%${term}%`);
  const { data: patients, error } = await query;

  return (
    <>
      <PageHeader title="Patients" description="Only clinic staff can view patient records." />

      {canManage(role) || role === 'staff' ? (
        <details className="group mb-6 rounded-2xl border border-slate-200 bg-white shadow-sm">
          <summary className="cursor-pointer list-none px-5 py-4 text-sm font-semibold text-slate-900 marker:hidden">+ Add patient</summary>
          <div className="border-t border-slate-100 px-5 pb-5 pt-4">
            <ActionForm action={createPatientAction} submitLabel="Add patient" resetOnSuccess>
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className={labelCls} htmlFor="full_name">Full name</label>
                  <input id="full_name" name="full_name" required className={inputCls} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="email">Email</label>
                  <input id="email" name="email" type="email" className={inputCls} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="phone">Phone</label>
                  <input id="phone" name="phone" className={inputCls} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="notes">Notes</label>
                  <input id="notes" name="notes" className={inputCls} />
                </div>
              </div>
            </ActionForm>
          </div>
        </details>
      ) : null}

      <Card>
        <form method="get" className="flex gap-2 border-b border-slate-100 p-4">
          <input name="q" defaultValue={sp.q ?? ''} placeholder="Search name, email or phone" className={inputCls} aria-label="Search patients" />
          <button type="submit" className={buttonCls('secondary')}>Search</button>
        </form>
        {error && <p className="px-5 py-3 text-sm text-red-700">{error.message}</p>}
        {(patients ?? []).length === 0 ? (
          <EmptyState icon={Users} title={term ? 'No patients match your search' : 'No patients yet'} description="Patients appear here once added or captured from chat." />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Name</th>
                  <th className="px-5 py-3 font-medium">Email</th>
                  <th className="px-5 py-3 font-medium">Phone</th>
                  <th className="px-5 py-3 font-medium">Registered</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(patients ?? []).map((p: any) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3 font-medium text-slate-900"><Link href={`/patients/${p.id}`} className="hover:text-teal-700">{p.full_name}</Link></td>
                    <td className="px-5 py-3 text-slate-600">{p.email ?? '—'}</td>
                    <td className="px-5 py-3 text-slate-600">{p.phone ?? '—'}</td>
                    <td className="px-5 py-3 text-slate-500">{formatDateTime(p.created_at, clinic.timezone)}</td>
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
