import Link from 'next/link';
import { signInAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { inputCls, labelCls } from '@/components/ui';

export default function LoginPage() {
  return (
    <>
      <h1 className="text-xl font-semibold text-slate-900">Sign in to your clinic</h1>
      <p className="mt-1 text-sm text-slate-500">Manage chats, appointments and patients.</p>
      <div className="mt-6">
        <ActionForm action={signInAction} submitLabel="Sign in" pendingLabel="Signing in…" className="space-y-4">
          <div>
            <label className={labelCls} htmlFor="email">Email</label>
            <input id="email" name="email" type="email" autoComplete="email" required className={inputCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="password">Password</label>
            <input id="password" name="password" type="password" autoComplete="current-password" required className={inputCls} />
          </div>
        </ActionForm>
      </div>
      <p className="mt-6 text-center text-sm text-slate-500">
        New to ReceptionAI?{' '}
        <Link href="/signup" className="font-medium text-teal-700 hover:underline">Create an account</Link>
      </p>
    </>
  );
}
