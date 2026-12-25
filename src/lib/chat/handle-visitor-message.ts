import { createAdminClient, AdminConfigError } from '@/lib/supabase/admin';
import { generateReply, AiUnavailableError } from '@/lib/ai/engine';
import { detectEmergency, detectHumanRequest, EMERGENCY_REPLY, HUMAN_HANDOFF_REPLY } from './safety';
import { newVisitorToken, rateLimit, tokenMatches, hashToken } from './security';

export interface VisitorMessageInput {
  clinicId: string;
  conversationId?: string;
  visitorToken?: string;
  message: string;
  visitorName?: string;
  ip: string;
}

export interface Reply {
  id: string;
  sender: 'ai' | 'system';
  body: string;
  created_at: string;
}

export interface VisitorMessageResult {
  status: number;
  body: Record<string, unknown>;
}

const MESSAGES_PER_CONVERSATION_LIMIT = 100;
const FALLBACK_BUSY =
  "I'm receiving a lot of messages right now, so I can't reply properly. Please try again in a minute, or leave your message here and our team will reply.";
const FALLBACK_FAILED =
  "I'm having trouble answering that right now. I've flagged this conversation for our team, who will reply here shortly.";

/**
 * Handles one visitor message end to end: session check, persistence, safety checks,
 * AI reply, and reply persistence. Called only from server routes.
 */
export async function handleVisitorMessage(input: VisitorMessageInput): Promise<VisitorMessageResult> {
  const admin = createAdminClient();

  if (!rateLimit(`ip:${input.ip}:${input.clinicId}`, 20, 60_000)) {
    return { status: 429, body: { error: 'rate_limited', message: 'Too many messages. Please wait a moment.' } };
  }

  const { data: clinic } = await admin
    .from('clinics')
    .select('id, name, timezone, address, phone, email, opening_hours')
    .eq('id', input.clinicId)
    .maybeSingle();
  if (!clinic) return { status: 404, body: { error: 'not_found', message: 'This chat is not available.' } };

  const { data: settings } = await admin
    .from('ai_settings')
    .select('enabled, provider, model, max_response_tokens, system_instructions, welcome_message')
    .eq('clinic_id', clinic.id)
    .maybeSingle();
  const aiEnabled = settings?.enabled ?? true;

  // ----- conversation session -----
  let conv: any;
  let visitorToken: string | undefined;
  const replies: Reply[] = [];

  if (input.conversationId) {
    const { data } = await admin
      .from('conversations')
      .select('*')
      .eq('id', input.conversationId)
      .eq('clinic_id', clinic.id)
      .maybeSingle();
    if (!data || !input.visitorToken || !tokenMatches(input.visitorToken, data.visitor_token_hash)) {
      return { status: 403, body: { error: 'invalid_session', message: 'This chat session is no longer valid. Start a new chat.' } };
    }
    conv = data;
  } else {
    visitorToken = newVisitorToken();
    const { data, error } = await admin
      .from('conversations')
      .insert({
        clinic_id: clinic.id,
        visitor_token_hash: hashToken(visitorToken),
        visitor_name: input.visitorName ?? null,
        status: 'open',
        handler: 'ai',
        last_message_at: new Date().toISOString(),
      })
      .select('*')
      .single();
    if (error) throw error;
    conv = data;
    if (settings?.welcome_message) {
      const welcome = await insertMessage(admin, clinic.id, conv.id, 'ai', settings.welcome_message);
      replies.push(welcome);
    }
  }

  if (!rateLimit(`conv:${conv.id}`, 30, 60_000)) {
    return { status: 429, body: { error: 'rate_limited', message: 'Too many messages. Please wait a moment.', conversationId: conv.id } };
  }

  const { count } = await admin
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conv.id)
    .eq('sender', 'patient');
  if ((count ?? 0) >= MESSAGES_PER_CONVERSATION_LIMIT) {
    return {
      status: 429,
      body: { error: 'conversation_limit', message: 'This conversation has reached its limit. Please email the clinic to continue.', conversationId: conv.id },
    };
  }

  // ----- save the patient's message -----
  await insertMessage(admin, clinic.id, conv.id, 'patient', input.message);
  await admin
    .from('conversations')
    .update({ last_message_at: new Date().toISOString(), unread_count: (conv.unread_count ?? 0) + 1 })
    .eq('id', conv.id);

  const base = {
    conversationId: conv.id,
    ...(visitorToken ? { visitorToken } : {}),
  };

  // Staff own the conversation: the AI stays silent until staff explicitly hand it back.
  if (conv.handler === 'human') {
    return { status: 200, body: { ...base, handled: 'human', replies } };
  }
  if (!aiEnabled) {
    return { status: 200, body: { ...base, handled: 'disabled', replies } };
  }

  // ----- deterministic safety checks -----
  if (detectEmergency(input.message)) {
    replies.push(await insertMessage(admin, clinic.id, conv.id, 'ai', EMERGENCY_REPLY));
    await admin.from('conversations').update({ status: 'pending' }).eq('id', conv.id);
    await addNote(admin, clinic.id, conv.id, `URGENT: possible emergency mentioned by patient. Please contact them now. Patient message: "${input.message.slice(0, 200)}"`);
    return { status: 200, body: { ...base, handled: 'emergency', replies } };
  }

  if (detectHumanRequest(input.message)) {
    replies.push(await insertMessage(admin, clinic.id, conv.id, 'ai', HUMAN_HANDOFF_REPLY));
    await admin.from('conversations').update({ handler: 'human', status: 'pending' }).eq('id', conv.id);
    await addNote(admin, clinic.id, conv.id, 'Patient asked to speak with a person. Conversation handed to staff.');
    return { status: 200, body: { ...base, handled: 'human_requested', replies } };
  }

  // ----- AI reply -----
  try {
    const text = await generateReply({
      admin,
      clinic,
      settings: settings ?? null,
      conversationId: conv.id,
      visitorName: conv.visitor_name ?? null,
    });
    replies.push(await insertMessage(admin, clinic.id, conv.id, 'ai', text));
    return { status: 200, body: { ...base, handled: 'ai', replies } };
  } catch (err) {
    const reason = err instanceof AiUnavailableError ? err.reason : 'failed';
    console.error('[chat] AI reply failed:', reason);
    replies.push(await insertMessage(admin, clinic.id, conv.id, 'system', reason === 'busy' ? FALLBACK_BUSY : FALLBACK_FAILED));
    await admin.from('conversations').update({ status: 'pending' }).eq('id', conv.id);
    await addNote(admin, clinic.id, conv.id, `AI reply failed (${reason === 'not_configured' ? 'AI key missing or invalid' : reason}). Staff review needed.`);
    return { status: 200, body: { ...base, handled: 'ai_error', ai_error: reason, replies } };
  }
}

async function insertMessage(admin: any, clinicId: string, conversationId: string, sender: string, body: string): Promise<Reply> {
  const { data, error } = await admin
    .from('messages')
    .insert({ clinic_id: clinicId, conversation_id: conversationId, sender, body })
    .select('id, sender, body, created_at')
    .single();
  if (error) throw error;
  return data as Reply;
}

async function addNote(admin: any, clinicId: string, conversationId: string, body: string) {
  await admin.from('internal_notes').insert({ clinic_id: clinicId, conversation_id: conversationId, author_id: null, source: 'ai', body });
}

export function isAdminConfigError(err: unknown) {
  return err instanceof AdminConfigError;
}
