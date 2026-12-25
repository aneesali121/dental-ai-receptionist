import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export class AdminConfigError extends Error {
  constructor() {
    super('Server is missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  }
}

export type AdminClient = SupabaseClient;

/**
 * Service-role client for server-only use: public chat endpoints (no Supabase session)
 * and AI tools. Never import this from client components. Every query must be scoped by clinic_id.
 */
export function createAdminClient(): AdminClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new AdminConfigError();
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
