import { Bot } from 'lucide-react';
import { saveAiSettingsAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Card, CardHeader, Notice, PageHeader, inputCls, labelCls } from '@/components/ui';
import { DemoState } from '@/components/demo-state';
import { getDataContext, isOwner } from '@/lib/session';
import { AiTestChat } from '@/components/ai-test-chat';

const DEFAULTS = {
  enabled: true,
  provider: 'anthropic',
  model: 'claude-haiku-5-5',
  system_instructions: '',
  welcome_message: 'Hello! Welcome to our clinic. How can I help you today?',
  max_response_tokens: 400,
};

export default async function AiSettingsPage() {
  const ctx = await getDataContext();
  if (!ctx) return <><PageHeader title="AI Configuration" /><DemoState title="AI Configuration" /></>;

  const { supabase, role } = ctx;
  const owner = isOwner(role);
  const { data } = await supabase.from('ai_settings').select('*').maybeSingle();
  const s = { ...DEFAULTS, ...(data ?? {}) };

  return (
    <>
      <PageHeader title="AI Configuration" description="How the AI receptionist behaves in website chats. Factual answers come only from the Knowledge Base." />

      <Notice tone="green" title="AI receptionist is live">
        Replies use Claude with your Knowledge Base, services and opening hours. Booking, rescheduling and cancellation are checked against the database. The matching key (ANTHROPIC_API_KEY or GROQ_API_KEY) must be set on the server.
      </Notice>
      {!owner && <Notice tone="blue" title="Read-only">Only clinic owners can change AI settings.</Notice>}

      <Card>
        <CardHeader title="Assistant" description="Core behavior and provider" />
        <div className="p-5">
          <ActionForm action={saveAiSettingsAction} submitLabel="Save configuration" disabled={!owner} className="space-y-5">
            <label className="flex items-center gap-3 text-sm text-slate-800">
              <input type="checkbox" name="enabled" defaultChecked={s.enabled} disabled={!owner} className="h-4 w-4 rounded border-slate-300 text-teal-600" />
              AI replies enabled
            </label>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="provider">AI provider</label>
                <select id="provider" name="provider" defaultValue={s.provider} disabled={!owner} className={inputCls}>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="groq">Groq (free tier available)</option>
                </select>
                <p className="mt-1 text-xs text-slate-500">Claude needs ANTHROPIC_API_KEY. Groq needs GROQ_API_KEY.</p>
              </div>
              <div>
                <label className={labelCls} htmlFor="model">Model</label>
                <input id="model" name="model" defaultValue={s.model} required disabled={!owner} className={inputCls} />
                <p className="mt-1 text-xs text-slate-500">Claude: claude-haiku-5-5. Groq: llama-3.3-70b-versatile.</p>
              </div>
              <div>
                <label className={labelCls} htmlFor="max_response_tokens">Maximum response length (tokens)</label>
                <input id="max_response_tokens" name="max_response_tokens" type="number" min={50} max={2000} defaultValue={s.max_response_tokens} required disabled={!owner} className={inputCls} />
              </div>
              <div>
                <label className={labelCls} htmlFor="welcome_message">Welcome message</label>
                <input id="welcome_message" name="welcome_message" defaultValue={s.welcome_message} required disabled={!owner} className={inputCls} />
              </div>
            </div>
            <div>
              <label className={labelCls} htmlFor="system_instructions">Additional instructions</label>
              <textarea id="system_instructions" name="system_instructions" rows={6} defaultValue={s.system_instructions ?? ''} disabled={!owner} className={inputCls} placeholder="Tone, things to avoid, when to escalate. Base rules (no diagnosis, no invented prices) always apply." />
              <p className="mt-1 text-xs text-slate-500">Core safety rules are enforced in code and cannot be overridden here.</p>
            </div>
          </ActionForm>
        </div>
      </Card>

      {owner && (
        <Card className="mt-6">
          <CardHeader title="Test the AI receptionist" description="Sends real messages through the live chat endpoint and the Claude API." />
          <AiTestChat clinicId={ctx.clinic.id} />
        </Card>
      )}

      <div className="mt-6 flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
        <Bot className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
        <p>
          The AI uses Knowledge Base entries for clinic hours, services, prices and policies, and never invents them. Human takeover always stops AI replies in that conversation.
        </p>
      </div>
    </>
  );
}
