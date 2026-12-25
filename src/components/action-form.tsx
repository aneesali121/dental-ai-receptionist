'use client';

import { useActionState, useEffect, useRef, type ReactNode } from 'react';
import { buttonCls } from '@/components/ui';

export type ActionState = { ok: boolean; error?: string; message?: string } | null;

type Props = {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  children: ReactNode;
  submitLabel: string;
  pendingLabel?: string;
  resetOnSuccess?: boolean;
  className?: string;
  disabled?: boolean;
};

/** A form bound to a server action that shows pending, error and success states. */
export function ActionForm({ action, children, submitLabel, pendingLabel = 'Saving…', resetOnSuccess, className, disabled }: Props) {
  const [state, formAction, pending] = useActionState(action, null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.ok && resetOnSuccess) formRef.current?.reset();
  }, [state, resetOnSuccess]);

  return (
    <form ref={formRef} action={formAction} className={className}>
      <fieldset disabled={pending || disabled} className="contents">
        {children}
      </fieldset>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending || disabled} className={buttonCls('primary')}>
          {pending ? pendingLabel : submitLabel}
        </button>
        {state?.error && <p role="alert" className="text-sm text-red-600">{state.error}</p>}
        {state?.ok && state.message && <p className="text-sm text-emerald-700">{state.message}</p>}
      </div>
    </form>
  );
}
