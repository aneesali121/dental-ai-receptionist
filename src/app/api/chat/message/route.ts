import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleVisitorMessage, isAdminConfigError } from '@/lib/chat/handle-visitor-message';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const Body = z.object({
  clinicId: z.string().uuid(),
  conversationId: z.string().uuid().optional(),
  visitorToken: z.string().min(20).max(200).optional(),
  message: z.string().trim().min(1, 'Message cannot be empty').max(2000),
  visitorName: z.string().trim().max(100).optional(),
});

/** Public endpoint used by the dashboard test chat and, later, the website widget. */
export async function POST(req: Request) {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json', message: 'Invalid request.' }, { status: 400 });
  }

  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid_request', message: parsed.error.issues[0]?.message ?? 'Invalid request.' }, { status: 400 });
  }

  const ip = (req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown').trim();

  try {
    const result = await handleVisitorMessage({ ...parsed.data, ip });
    return NextResponse.json(result.body, { status: result.status });
  } catch (err) {
    if (isAdminConfigError(err)) {
      return NextResponse.json({ error: 'not_configured', message: 'Chat is not available right now.' }, { status: 503 });
    }
    console.error('[chat/message] unexpected error', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'server_error', message: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
