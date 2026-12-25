import Link from 'next/link';
import { signUpAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { inputCls, labelCls } from '@/components/ui';

export default function SignupPage() {
  return (
    <>
      <h1 className="text-xl font-semibold text-slate-900">Create your account</h1>
      <p className="mt-1 text-sm text-slate-500">You will set up your clinic in the next step.</p>
      <div className="mt-6">
        <ActionForm action={signUpAction} submitLabel="Create account" pendingLabel="Creating…" className="space-y-4">
          <div>
            <label className={labelCls} htmlFor="name">Full name</label>
            <input id="name" name="name" required className={inputCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="email">Work email</label>
            <input id="email" name="email" type="email" autoComplete="email" required className={inputCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="password">Password</label>
            <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required className={inputCls} />
            <p className="mt-1 text-xs text-slate-500">At least 8 characters.</p>
          </div>
        </ActionForm>
      </div>
      <p className="mt-6 text-center text-sm text-slate-500">
        Already have an account?{' '}
        <Link href="/login" className="font-medium text-teal-700 hover:underline">Sign in</Link>
      </p>
    </>
  );
}
