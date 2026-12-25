import { BookOpen } from 'lucide-react';
import { createKnowledgeAction, deleteKnowledgeAction, updateKnowledgeAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Badge, Card, EmptyState, Notice, PageHeader, buttonCls, inputCls, labelCls } from '@/components/ui';
import { DemoState } from '@/components/demo-state';
import { getDataContext, isOwner } from '@/lib/session';
import { formatDateTime } from '@/lib/time';

export default async function KnowledgeBasePage() {
  const ctx = await getDataContext();
  if (!ctx) return <><PageHeader title="Knowledge Base" /><DemoState title="Knowledge Base" /></>;

  const { supabase, clinic, role } = ctx;
  const owner = isOwner(role);
  const { data: entries, error } = await supabase
    .from('knowledge_base')
    .select('id, title, category, content, updated_at')
    .order('category')
    .order('title');

  return (
    <>
      <PageHeader
        title="Knowledge Base"
        description="The only source the AI uses for clinic facts, services, prices and policies. Edits apply to new replies immediately."
      />
      {error && <Notice tone="red" title="Could not load entries">{error.message}</Notice>}
      {!owner && <Notice tone="blue" title="Read-only">Only clinic owners can change the knowledge base.</Notice>}

      {owner && (
        <details className="group mb-6 rounded-2xl border border-slate-200 bg-white shadow-sm">
          <summary className="cursor-pointer list-none px-5 py-4 text-sm font-semibold text-slate-900 marker:hidden">+ Add entry</summary>
          <div className="border-t border-slate-100 px-5 pb-5 pt-4">
            <EntryForm action={createKnowledgeAction} submitLabel="Add entry" />
          </div>
        </details>
      )}

      {(entries ?? []).length === 0 ? (
        <Card>
          <EmptyState
            icon={BookOpen}
            title="No knowledge base entries yet"
            description="Add your opening hours, services, approved prices, policies and FAQs. The AI cannot answer clinic questions without them."
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {(entries ?? []).map((e: any) => (
            <Card key={e.id} className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-semibold text-slate-900">{e.title}</h2>
                  <p className="text-xs text-slate-500">Updated {formatDateTime(e.updated_at, clinic.timezone)}</p>
                </div>
                <Badge tone="teal">{e.category}</Badge>
              </div>
              <p className="mt-3 line-clamp-4 whitespace-pre-wrap text-sm text-slate-600">{e.content}</p>
              {owner && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <details className="w-full">
                    <summary className={`${buttonCls('secondary', 'sm')} cursor-pointer list-none`}>Edit</summary>
                    <div className="mt-3">
                      <EntryForm action={updateKnowledgeAction} submitLabel="Save changes" entry={e} />
                    </div>
                  </details>
                  <form action={deleteKnowledgeAction}>
                    <input type="hidden" name="id" value={e.id} />
                    <button type="submit" className={buttonCls('danger', 'sm')}>Delete</button>
                  </form>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

function EntryForm({ action, submitLabel, entry }: { action: any; submitLabel: string; entry?: any }) {
  return (
    <ActionForm action={action} submitLabel={submitLabel} resetOnSuccess={!entry} className="space-y-4">
      {entry && <input type="hidden" name="id" value={entry.id} />}
      <div className="grid gap-4 md:grid-cols-[1fr_200px]">
        <div>
          <label className={labelCls}>Title</label>
          <input name="title" required defaultValue={entry?.title ?? ''} placeholder="Opening hours" className={inputCls} />
        </div>
        <div>
          <label className={labelCls}>Category</label>
          <input name="category" defaultValue={entry?.category ?? ''} placeholder="general, services, pricing…" className={inputCls} />
        </div>
      </div>
      <div>
        <label className={labelCls}>Content</label>
        <textarea name="content" required rows={5} minLength={10} defaultValue={entry?.content ?? ''} className={inputCls} />
      </div>
    </ActionForm>
  );
}
