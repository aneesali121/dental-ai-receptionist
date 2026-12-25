import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';

export type Role = 'owner' | 'receptionist' | 'staff';

export interface Session {
  configured: boolean;
  user: { id: string; email: string; name: string | null } | null;
  clinic: { id: string; name: string; role: Role; timezone: string } | null;
}

export const getSession = cache(async (): Promise<Session> => {
  if (!isSupabaseConfigured()) return { configured: false, user: null, clinic: null };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { configured: true, user: null, clinic: null };

  const { data: membership } = await supabase
    .from('clinic_members')
    .select('role, clinic_id, clinics(name, timezone)')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name')
    .eq('id', user.id)
    .maybeSingle();

  return {
    configured: true,
    user: { id: user.id, email: user.email ?? '', name: profile?.full_name ?? null },
    clinic: membership
      ? (() => {
          // PostgREST may return the embedded row as an object or a one-element array.
          const embed: any = Array.isArray(membership.clinics) ? membership.clinics[0] : membership.clinics;
          return {
            id: membership.clinic_id,
            name: embed?.name ?? 'Clinic',
            role: membership.role as Role,
            timezone: embed?.timezone ?? 'UTC',
          };
        })()
      : null,
  };
});

/** Returns a scoped Supabase client and clinic context, or null in demo / signed-out / no-clinic states. */
export async function getDataContext() {
  const session = await getSession();
  if (!session.configured || !session.user || !session.clinic) return null;
  return {
    supabase: await createClient(),
    clinic: session.clinic,
    user: session.user,
    role: session.clinic.role,
  };
}

export const canManage = (role: Role) => role === 'owner' || role === 'receptionist';
export const isOwner = (role: Role) => role === 'owner';
