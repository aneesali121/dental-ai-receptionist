'use client';

import { useEffect } from 'react';
import { Card, EmptyState, buttonCls } from '@/components/ui';
import { AlertTriangle } from 'lucide-react';

export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <Card>
      <EmptyState icon={AlertTriangle} title="Something went wrong loading this page" description={error.message || 'Please try again.'}>
        <button type="button" onClick={reset} className={buttonCls('primary')}>Try again</button>
      </EmptyState>
    </Card>
  );
}
