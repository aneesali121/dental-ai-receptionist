import { Database, Building2 } from 'lucide-react';
import { EmptyState, Card, Notice } from '@/components/ui';
import { isSupabaseConfigured } from '@/lib/config';

/** Shown on every page when there is no live data to display. Clearly labeled; never fabricated numbers. */
export function DemoState({ title }: { title: string }) {
  const configured = isSupabaseConfigured();
  return (
    <Card>
      <EmptyState
        icon={configured ? Building2 : Database}
        title={configured ? `No clinic linked to ${title}` : `${title}: demo mode (no database)`}
        description={
          configured
            ? 'Sign in with an account that belongs to a clinic, or create a clinic to get started.'
            : 'Connect Supabase by adding NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local. No sample numbers are shown.'
        }
      />
      {!configured && (
        <div className="px-6 pb-8">
          <Notice tone="blue" title="Setup steps">
            Run the SQL in supabase/migrations (0001 then 0002), copy .env.example to .env.local, and restart the dev server.
          </Notice>
        </div>
      )}
    </Card>
  );
}
