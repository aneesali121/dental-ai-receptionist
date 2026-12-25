import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient, AdminConfigError } from '@/lib/supabase/admin';
import { tokenMatches } from '@/lib/chat/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Query = z.object({
  clinicId: z.string().uuid(),
  conversationId: z.string().uuid(),
  visitorToken: z.string().min(20).max(200),
});

/** Lets the chat restore its transcript after a page reload. Staff-only notes are never returned. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const parsed = Query.safeParse({
    clinicId: url.searchParams.get('clinicId'),
    conversationId: url.searchParams.get('conversationId'),
    visitorToken: url.searchParams.get('visitorToken'),
  });
  if (!parsed.success) return NextResponse.json({ error: 'invalid_request' }, { status: 400 });

  try {
    const admin = createAdminClient();
    const { data: conv } = await admin
      .from('conversations')
      .select('id, status, handler, visitor_token_hash')
      .eq('id', parsed.data.conversationId)
      .eq('clinic_id', parsed.data.clinicId)
      .maybeSingle();
    if (!conv || !tokenMatches(parsed.data.visitorToken, conv.visitor_token_hash)) {
      return NextResponse.json({ error: 'invalid_session' }, { status: 403 });
    }
    const { data: messages } = await admin
      .from('messages')
      .select('id, sender, body, created_at')
      .eq('conversation_id', conv.id)
      .in('sender', ['patient', 'ai', 'system', 'staff'])
      .order('created_at', { ascending: true })
      .limit(300);
    return NextResponse.json({ conversationId: conv.id, handler: conv.handler, status: conv.status, messages: messages ?? [] });
  } catch (err) {
    if (err instanceof AdminConfigError) return NextResponse.json({ error: 'not_configured' }, { status: 503 });
    console.error('[chat/history]', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }
}
