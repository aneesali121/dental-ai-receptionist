'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

/** Refreshes server-rendered data when messages or conversations change for this clinic. */
export function RealtimeRefresh({ clinicId }: { clinicId: string }) {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`clinic-${clinicId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `clinic_id=eq.${clinicId}` }, () =>
        router.refresh(),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations', filter: `clinic_id=eq.${clinicId}` }, () =>
        router.refresh(),
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [clinicId, router]);

  return null;
}
