'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3,
  BookOpen,
  Bot,
  CalendarDays,
  History,
  LayoutDashboard,
  MessagesSquare,
  Settings,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/components/ui';
import { Logo } from '@/components/logo';
import type { Role } from '@/lib/session';

type NavItem = { href: string; label: string; icon: LucideIcon; ownerOnly?: boolean };

export const NAV_ITEMS: NavItem[] = [
  { href: '/overview', label: 'Overview', icon: LayoutDashboard },
  { href: '/inbox', label: 'Live Chat Inbox', icon: MessagesSquare },
  { href: '/appointments', label: 'Appointments', icon: CalendarDays },
  { href: '/patients', label: 'Patients', icon: Users },
  { href: '/conversations', label: 'Conversation History', icon: History },
  { href: '/knowledge-base', label: 'Knowledge Base', icon: BookOpen },
  { href: '/ai-settings', label: 'AI Configuration', icon: Bot, ownerOnly: true },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/team', label: 'Team Management', icon: UserCog, ownerOnly: true },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export function Sidebar({ role, clinicName, onNavigate }: { role: Role; clinicName: string; onNavigate?: () => void }) {
  const pathname = usePathname();
  const items = NAV_ITEMS.filter((i) => !i.ownerOnly || role === 'owner');

  return (
    <div className="flex h-full flex-col bg-navy-900 text-slate-300">
      <div className="flex items-center gap-3 px-5 py-5">
        <Logo className="h-8 w-8" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white">ReceptionAI</p>
          <p className="truncate text-xs text-slate-400">{clinicName}</p>
        </div>
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 pb-6" aria-label="Main navigation">
        {items.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition',
                active ? 'bg-navy-700 text-white shadow-inner' : 'hover:bg-navy-800 hover:text-white',
              )}
            >
              <Icon className={cn('h-4 w-4', active ? 'text-teal-300' : 'text-slate-400')} />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
