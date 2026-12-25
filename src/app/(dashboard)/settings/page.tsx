import { saveClinicAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Card, CardHeader, Notice, PageHeader, inputCls, labelCls } from '@/components/ui';
import { DemoState } from '@/components/demo-state';
import { getDataContext, isOwner } from '@/lib/session';

const DAYS = [
  { key: 'mon', label: 'Monday' },
  { key: 'tue', label: 'Tuesday' },
  { key: 'wed', label: 'Wednesday' },
  { key: 'thu', label: 'Thursday' },
  { key: 'fri', label: 'Friday' },
  { key: 'sat', label: 'Saturday' },
  { key: 'sun', label: 'Sunday' },
] as const;

export default async function SettingsPage() {
  const ctx = await getDataContext();
  if (!ctx) return <><PageHeader title="Settings" /><DemoState title="Settings" /></>;

  const { supabase, clinic, role, user } = ctx;
  const owner = isOwner(role);
  const { data: c } = await supabase
    .from('clinics')
    .select('name, address, phone, email, timezone, opening_hours')
    .eq('id', clinic.id)
    .maybeSingle();
  const hours: Record<string, string | null> = (c?.opening_hours as any) ?? {};

  return (
    <>
      <PageHeader title="Settings" description="Clinic details shown to patients. Opening hours decide which appointment times the AI can offer." />
      {!owner && <Notice tone="blue" title="Read-only">Only clinic owners can change these settings.</Notice>}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Clinic details" />
          <div className="p-5">
            <ActionForm action={saveClinicAction} submitLabel="Save clinic" disabled={!owner} className="space-y-4">
              <div>
                <label className={labelCls} htmlFor="name">Clinic name</label>
                <input id="name" name="name" required defaultValue={c?.name ?? ''} disabled={!owner} className={inputCls} />
              </div>
              <div>
                <label className={labelCls} htmlFor="address">Address</label>
                <input id="address" name="address" defaultValue={c?.address ?? ''} disabled={!owner} className={inputCls} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelCls} htmlFor="phone">Phone</label>
                  <input id="phone" name="phone" defaultValue={c?.phone ?? ''} disabled={!owner} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="email">Contact email</label>
                  <input id="email" name="email" type="email" defaultValue={c?.email ?? ''} disabled={!owner} className={inputCls} />
                </div>
              </div>
              <div>
                <label className={labelCls} htmlFor="timezone">Timezone (IANA)</label>
                <input id="timezone" name="timezone" required defaultValue={c?.timezone ?? clinic.timezone} placeholder="Europe/London" disabled={!owner} className={inputCls} />
                <p className="mt-1 text-xs text-slate-500">Appointment times and dashboard days use this timezone.</p>
              </div>

              <div className="border-t border-slate-100 pt-4">
                <p className="text-sm font-medium text-slate-900">Opening hours</p>
                <p className="mb-3 text-xs text-slate-500">Use 24-hour times, for example 09:00-17:00. Leave blank or type “closed” for days off. Appointments are offered in 30-minute steps inside these hours.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {DAYS.map((d) => (
                    <div key={d.key}>
                      <label className={labelCls} htmlFor={`hours_${d.key}`}>{d.label}</label>
                      <input id={`hours_${d.key}`} name={`hours_${d.key}`} defaultValue={hours[d.key] ?? ''} placeholder="closed" disabled={!owner} className={inputCls} />
                    </div>
                  ))}
                </div>
              </div>
            </ActionForm>
          </div>
        </Card>

        <Card>
          <CardHeader title="Your account" />
          <dl className="space-y-3 p-5 text-sm">
            <div><dt className="text-xs text-slate-500">Name</dt><dd className="text-slate-900">{ctx.user.name ?? '—'}</dd></div>
            <div><dt className="text-xs text-slate-500">Email</dt><dd className="text-slate-900">{user.email}</dd></div>
            <div><dt className="text-xs text-slate-500">Role</dt><dd className="capitalize text-slate-900">{role}</dd></div>
          </dl>
        </Card>
      </div>
    </>
  );
}
