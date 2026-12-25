import Anthropic from '@anthropic-ai/sdk';
import type { AdminClient } from '@/lib/supabase/admin';
import { executeTool, TOOL_DEFINITIONS, type ToolContext } from '@/lib/booking/tools';
import type { OpeningHours } from '@/lib/booking/availability';
import { buildSystemPrompt } from './prompt';

export type AiProvider = 'anthropic' | 'groq';
export type AiFailureReason = 'not_configured' | 'busy' | 'failed';

export class AiUnavailableError extends Error {
  constructor(public readonly reason: AiFailureReason) {
    super(`AI unavailable: ${reason}`);
  }
}

const MAX_TOOL_ROUNDS = 6;
const REQUEST_TIMEOUT_MS = 25_000;
const ANTHROPIC_DEFAULT_MODEL = 'claude-haiku-5-5';
export const GROQ_DEFAULT_MODEL = 'llama-3.3-70b-versatile';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

let anthropicClient: Anthropic | null = null;
function getAnthropicClient(): Anthropic {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new AiUnavailableError('not_configured');
  if (!anthropicClient) anthropicClient = new Anthropic({ apiKey: key, maxRetries: 2, timeout: REQUEST_TIMEOUT_MS });
  return anthropicClient;
}

export interface HistoryRow {
  sender: 'patient' | 'ai' | 'staff' | 'system';
  body: string;
}

export type ChatTurn = { role: 'user' | 'assistant'; content: string };

/**
 * Converts stored messages into alternating turns: patient = user, AI and staff = assistant.
 * Consecutive same-role turns are merged, leading assistant turns are dropped, system notices are skipped.
 */
export function toClaudeMessages(history: HistoryRow[]): ChatTurn[] {
  const out: ChatTurn[] = [];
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

/** Converts the Anthropic-style tool definitions to the OpenAI/Groq function format. */
export function toOpenAiTools(tools: Anthropic.Tool[]) {
  return tools.map((t) => ({
    type: 'function' as const,
    function: { name: t.name, description: t.description ?? '', parameters: t.input_schema },
  }));
}

type OpenAiToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
type OpenAiMessage =
  | { role: 'system' | 'user' | 'assistant'; content: string | null; tool_calls?: OpenAiToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

type GroqResponse = {
  choices?: { message?: { content?: string | null; tool_calls?: OpenAiToolCall[] } }[];
};

export interface EngineInput {
  admin: AdminClient;
  clinic: { id: string; name: string; timezone: string; address: string | null; phone: string | null; email: string | null; opening_hours: OpeningHours };
  settings: { provider: string; model: string; max_response_tokens: number; system_instructions: string | null } | null;
  conversationId: string;
  visitorName: string | null;
}

/** Runs one patient turn through the configured provider, executing tools until a text reply is produced. */
export async function generateReply(input: EngineInput): Promise<string> {
  const { admin, clinic, settings, conversationId, visitorName } = input;
  const provider: AiProvider = settings?.provider === 'groq' ? 'groq' : 'anthropic';
  const maxTokens = settings?.max_response_tokens ?? 400;

  const [{ data: services }, { data: knowledge }, { data: history }] = await Promise.all([
    admin.from('services').select('name, description, duration_minutes, price').eq('clinic_id', clinic.id).eq('active', true).order('name'),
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

  const turns = toClaudeMessages(((history ?? []) as HistoryRow[]).reverse());
  if (turns.length === 0 || turns[turns.length - 1].role !== 'user') {
    throw new AiUnavailableError('failed');
  }

  const toolCtx: ToolContext = { admin, clinic, conversationId };

  if (provider === 'groq') {
    // A Claude model name left in the settings should not be sent to Groq.
    const requested = settings?.model ?? '';
    const model = requested && !requested.startsWith('claude') ? requested : GROQ_DEFAULT_MODEL;
    return runGroq({ system, turns, model, maxTokens, toolCtx });
  }

  const model = settings?.model && !settings.model.startsWith('llama') ? settings.model : ANTHROPIC_DEFAULT_MODEL;
  return runAnthropic({ system, turns, model, maxTokens, toolCtx });
}

async function runAnthropic(opts: { system: string; turns: ChatTurn[]; model: string; maxTokens: number; toolCtx: ToolContext }): Promise<string> {
  const claude = getAnthropicClient();
  const messages: Anthropic.MessageParam[] = opts.turns.map((t) => ({ role: t.role, content: t.content }));

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const response = await claude.messages.create({
        model: opts.model,
        max_tokens: opts.maxTokens,
        system: opts.system,
        tools: TOOL_DEFINITIONS,
        messages,
      });

      if (response.stop_reason === 'tool_use') {
        messages.push({ role: 'assistant', content: response.content as Anthropic.ContentBlockParam[] });
        const results: Anthropic.ToolResultBlockParam[] = [];
        for (const block of response.content) {
          if (block.type !== 'tool_use') continue;
          const output = await executeTool(block.name, block.input, opts.toolCtx);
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

async function runGroq(opts: { system: string; turns: ChatTurn[]; model: string; maxTokens: number; toolCtx: ToolContext }): Promise<string> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new AiUnavailableError('not_configured');

  const tools = toOpenAiTools(TOOL_DEFINITIONS);
  const convo: OpenAiMessage[] = [{ role: 'system', content: opts.system }, ...opts.turns.map((t) => ({ role: t.role, content: t.content }))];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const data = await postGroq(key, {
      model: opts.model,
      messages: convo,
      tools,
      tool_choice: 'auto',
      max_tokens: opts.maxTokens,
      temperature: 0.2,
    });

    const msg = data.choices?.[0]?.message;
    const calls = msg?.tool_calls ?? [];

    if (calls.length > 0) {
      convo.push({ role: 'assistant', content: msg?.content ?? null, tool_calls: calls });
      for (const call of calls) {
        const output = await executeTool(call.function.name, parseToolArgs(call.function.arguments), opts.toolCtx);
        convo.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(output) });
      }
      continue;
    }

    const text = (msg?.content ?? '').trim();
    if (!text) throw new AiUnavailableError('failed');
    return text;
  }
  throw new AiUnavailableError('failed');
}

function parseToolArgs(raw: string): unknown {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

async function postGroq(key: string, body: unknown): Promise<GroqResponse> {
  let res: Response;
  try {
    res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    console.error('[ai] Groq network error', err instanceof Error ? err.message : err);
    throw new AiUnavailableError('failed');
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error('[ai] Groq API error', res.status, detail.slice(0, 300));
    if (res.status === 429 || res.status === 503) throw new AiUnavailableError('busy');
    if (res.status === 401 || res.status === 403) throw new AiUnavailableError('not_configured');
    throw new AiUnavailableError('failed');
  }

  return (await res.json()) as GroqResponse;
}
