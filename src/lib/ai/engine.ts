import Anthropic from '@anthropic-ai/sdk';
import type { AdminClient } from '@/lib/supabase/admin';
import { executeTool, TOOL_DEFINITIONS } from '@/lib/booking/tools';
import type { OpeningHours } from '@/lib/booking/availability';
import { buildSystemPrompt } from './prompt';

export type AiFailureReason = 'not_configured' | 'busy' | 'failed';

export class AiUnavailableError extends Error {
  constructor(public readonly reason: AiFailureReason) {
    super(`AI unavailable: ${reason}`);
  }
}

const MAX_TOOL_ROUNDS = 6;
const REQUEST_TIMEOUT_MS = 25_000;

let client: Anthropic | null = null;
function getClient(): Anthropic {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new AiUnavailableError('not_configured');
  if (!client) client = new Anthropic({ apiKey: key, maxRetries: 2, timeout: REQUEST_TIMEOUT_MS });
  return client;
}

export interface HistoryRow {
  sender: 'patient' | 'ai' | 'staff' | 'system';
  body: string;
}

/**
 * Converts stored messages into Claude's turn format: patient = user, AI and staff = assistant.
 * Consecutive same-role turns are merged, leading assistant turns are dropped, system notices are skipped.
 */
export function toClaudeMessages(history: HistoryRow[]): Anthropic.MessageParam[] {
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of history) {
    if (m.sender === 'system') continue;
    const role = m.sender === 'patient' ? 'user' : 'assistant';
    const text = m.sender === 'staff' ? `[Clinic staff member] ${m.body}` : m.body;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n\n${text}`;
    else out.push({ role, content: text });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

export interface EngineInput {
  admin: AdminClient;
  clinic: { id: string; name: string; timezone: string; address: string | null; phone: string | null; email: string | null; opening_hours: OpeningHours };
  settings: { model: string; max_response_tokens: number; system_instructions: string | null; provider: string } | null;
  conversationId: string;
  visitorName: string | null;
}

/** Runs one patient turn through Claude, executing tools until Claude returns a text reply. */
export async function generateReply(input: EngineInput): Promise<string> {
  const { admin, clinic, settings, conversationId, visitorName } = input;
  if (settings && settings.provider !== 'anthropic') throw new AiUnavailableError('failed');

  const [{ data: services }, { data: knowledge }, { data: history }] = await Promise.all([
    admin
      .from('services')
      .select('name, description, duration_minutes, price')
      .eq('clinic_id', clinic.id)
      .eq('active', true)
      .order('name'),
    admin.from('knowledge_base').select('title, category, content').eq('clinic_id', clinic.id).order('category').limit(200),
    admin
      .from('messages')
      .select('sender, body, created_at')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(40),
  ]);

  const nowText = new Intl.DateTimeFormat('en-GB', {
    timeZone: clinic.timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());

  const system = buildSystemPrompt({
    clinic: { ...clinic },
    services: (services ?? []) as any,
    knowledge: (knowledge ?? []) as any,
    systemInstructions: settings?.system_instructions ?? null,
    visitorName,
    nowText,
  });

  const messages = toClaudeMessages(((history ?? []) as HistoryRow[]).reverse());
  if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
    throw new AiUnavailableError('failed');
  }

  const claude = getClient();
  const toolCtx = { admin, clinic, conversationId };

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const response = await claude.messages.create({
        model: settings?.model || 'claude-haiku-5-5',
        max_tokens: settings?.max_response_tokens ?? 400,
        system,
        tools: TOOL_DEFINITIONS,
        messages,
      });

      if (response.stop_reason === 'tool_use') {
        messages.push({ role: 'assistant', content: response.content as Anthropic.ContentBlockParam[] });
        const results: Anthropic.ToolResultBlockParam[] = [];
        for (const block of response.content) {
          if (block.type !== 'tool_use') continue;
          const output = await executeTool(block.name, block.input, toolCtx);
          results.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(output) });
        }
        messages.push({ role: 'user', content: results });
        continue;
      }

      const text = response.content
        .filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
        .trim();
      if (!text) throw new AiUnavailableError('failed');
      return text;
    }
    throw new AiUnavailableError('failed');
  } catch (err) {
    if (err instanceof AiUnavailableError) throw err;
    if (err instanceof Anthropic.APIError) {
      const status = err.status ?? 0;
      console.error('[ai] Claude API error', status, err.message);
      if (status === 429 || status === 529) throw new AiUnavailableError('busy');
      if (status === 401 || status === 403) throw new AiUnavailableError('not_configured');
    } else {
      console.error('[ai] unexpected error', err instanceof Error ? err.message : err);
    }
    throw new AiUnavailableError('failed');
  }
}


