import type { ReactNode } from 'react';
import { Logo } from '@/components/logo';
import { isSupabaseConfigured } from '@/lib/config';
import { Notice } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-navy-900 via-navy-800 to-teal-900 px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3 text-white">
          <Logo className="h-9 w-9" />
          <span className="text-xl font-semibold tracking-tight">ReceptionAI</span>
        </div>
        <div className="rounded-2xl bg-white p-8 shadow-xl">
          {!isSupabaseConfigured() && (
            <Notice tone="amber" title="Database not connected">
              Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local, then restart the dev server.
            </Notice>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}
