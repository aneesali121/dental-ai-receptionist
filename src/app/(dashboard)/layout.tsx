import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { RealtimeRefresh } from '@/components/realtime-refresh';
import { Notice } from '@/components/ui';
import { getSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const session = await getSession();

  if (session.configured && !session.user) redirect('/login');
  if (session.configured && session.user && !session.clinic) redirect('/onboarding');

  const clinicName = session.clinic?.name ?? 'ReceptionAI';
  const userLabel = session.user?.name || session.user?.email || 'Demo mode';

  return (
    <AppShell role={session.clinic?.role ?? null} clinicName={clinicName} userLabel={userLabel}>
      {session.clinic && <RealtimeRefresh clinicId={session.clinic.id} />}
      {!session.configured && (
        <Notice tone="amber" title="Demo mode: database not connected">
          Pages show empty states until Supabase is configured. No sample data is displayed.
        </Notice>
      )}
      {children}
    </AppShell>
  );
}
