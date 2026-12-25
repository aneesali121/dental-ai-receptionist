import { redirect } from 'next/navigation';
import { createClinicAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Card } from '@/components/ui';
import { inputCls, labelCls } from '@/components/ui';
import { getSession } from '@/lib/session';
import { Logo } from '@/components/logo';

export const dynamic = 'force-dynamic';

export default async function OnboardingPage() {
  const session = await getSession();
  if (!session.user) redirect('/login');
  if (session.clinic) redirect('/overview');

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-md p-8">
        <div className="mb-5 flex items-center gap-3">
          <Logo className="h-9 w-9" />
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Set up your clinic</h1>
            <p className="text-sm text-slate-500">You will become the owner of this workspace.</p>
          </div>
        </div>
        {!session.configured && (
          <p className="mb-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">Database not connected. Add Supabase variables to continue.</p>
        )}
        <ActionForm action={createClinicAction} submitLabel="Create clinic" pendingLabel="Creating…">
          <label className={labelCls} htmlFor="name">Clinic name</label>
          <input id="name" name="name" required placeholder="Bright Smile Dental" className={inputCls} />
        </ActionForm>
      </Card>
    </div>
  );
}
