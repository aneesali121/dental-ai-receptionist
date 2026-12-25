'use client';

import { useState, type FormEvent } from 'react';
import { Send, RotateCcw } from 'lucide-react';
import { buttonCls, cn, inputCls } from '@/components/ui';

type Msg = { id: string; sender: 'patient' | 'ai' | 'system' | 'staff'; body: string };

/**
 * Talks to the real public chat endpoint, exactly as a website visitor would.
 * Conversations appear in the Live Chat Inbox with the name "Test visitor".
 */
export function AiTestChat({ clinicId }: { clinicId: string }) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function send(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;
    setSending(true);
    setNotice(null);
    setInput('');
    setMessages((m) => [...m, { id: `local-${Date.now()}`, sender: 'patient', body: text }]);
    try {
      const res = await fetch('/api/chat/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clinicId,
          conversationId: conversationId ?? undefined,
          visitorToken: token ?? undefined,
          message: text,
          visitorName: conversationId ? undefined : 'Test visitor',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.message ?? 'The chat request failed.');
        return;
      }
      if (data.visitorToken) setToken(data.visitorToken);
      if (data.conversationId) setConversationId(data.conversationId);
      const incoming: Msg[] = (data.replies ?? []).map((r: any) => ({ id: r.id, sender: r.sender, body: r.body }));
      setMessages((m) => [...m, ...incoming]);
      if (data.handled === 'human' || data.handled === 'human_requested') setNotice('Conversation handed to staff. The AI will not reply until staff return it.');
      if (data.handled === 'disabled') setNotice('AI replies are turned off in AI Configuration.');
      if (data.handled === 'ai_error') setNotice(`AI reply failed (${data.ai_error}). The conversation was flagged for staff.`);
    } catch {
      setNotice('Network error. Check your connection and try again.');
    } finally {
      setSending(false);
    }
  }

  function reset() {
    setMessages([]);
    setConversationId(null);
    setToken(null);
    setNotice(null);
  }

  return (
    <div className="flex h-[480px] flex-col">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
        <p className="text-xs text-slate-500">
          {conversationId ? 'Live conversation (visible in the inbox as "Test visitor")' : 'Send a message to start a test conversation'}
        </p>
        <button type="button" onClick={reset} className={buttonCls('ghost', 'sm')}>
          <RotateCcw className="h-3.5 w-3.5" /> New chat
        </button>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/60 px-5 py-4">
        {messages.length === 0 && <p className="py-8 text-center text-sm text-slate-500">Try: “What are your opening hours?” or “I'd like to book a cleaning.”</p>}
        {messages.map((m) => (
          <div key={m.id} className={cn('flex', m.sender === 'patient' ? 'justify-end' : 'justify-start')}>
            <div
              className={cn(
                'max-w-[80%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm shadow-sm',
                m.sender === 'patient' ? 'bg-navy-800 text-white' : m.sender === 'system' ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' : 'bg-white text-slate-800 ring-1 ring-slate-200',
              )}
            >
              <p className={cn('mb-0.5 text-[11px] font-medium', m.sender === 'patient' ? 'text-teal-200' : 'text-slate-500')}>
                {m.sender === 'patient' ? 'You' : m.sender === 'ai' ? 'AI receptionist' : m.sender === 'system' ? 'System' : 'Staff'}
              </p>
              {m.body}
            </div>
          </div>
        ))}
        {sending && <p className="text-xs text-slate-500">AI is typing…</p>}
      </div>
      {notice && <p className="border-t border-amber-100 bg-amber-50 px-5 py-2 text-xs text-amber-900">{notice}</p>}
      <form onSubmit={send} className="flex gap-2 border-t border-slate-100 p-3">
        <input value={input} onChange={(e) => setInput(e.target.value)} maxLength={2000} placeholder="Type a message" className={inputCls} aria-label="Test message" />
        <button type="submit" disabled={sending || !input.trim()} className={buttonCls('primary')}>
          <Send className="h-4 w-4" />
          <span className="sr-only sm:not-sr-only">Send</span>
        </button>
      </form>
    </div>
  );
}
