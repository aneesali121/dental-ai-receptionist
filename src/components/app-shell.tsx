'use client';

import { useState, type ReactNode } from 'react';
import { Menu, X } from 'lucide-react';
import { Sidebar } from '@/components/sidebar';
import { signOutAction } from '@/app/actions';
import { buttonCls } from '@/components/ui';
import type { Role } from '@/lib/session';

export function AppShell({
  children,
  role,
  clinicName,
  userLabel,
}: {
  children: ReactNode;
  role: Role | null;
  clinicName: string;
  userLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const effectiveRole: Role = role ?? 'staff';

  return (
    <div className="min-h-screen lg:flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:w-64 lg:flex-col">
        <Sidebar role={effectiveRole} clinicName={clinicName} />
      </aside>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 shadow-xl">
            <Sidebar role={effectiveRole} clinicName={clinicName} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-h-screen min-w-0 flex-1 flex-col lg:pl-64">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label={open ? 'Close menu' : 'Open menu'}
            >
              {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <span className="text-sm font-medium text-slate-700 lg:hidden">{clinicName}</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-slate-500 sm:inline">{userLabel}</span>
            {role && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs capitalize text-slate-600">{role}</span>}
            <form action={signOutAction}>
              <button type="submit" className={buttonCls('secondary', 'sm')}>Sign out</button>
            </form>
          </div>
        </header>
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
