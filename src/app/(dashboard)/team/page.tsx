import { Users } from 'lucide-react';
import { addTeamMemberAction, updateMemberRoleAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Badge, Card, CardHeader, EmptyState, Notice, PageHeader, buttonCls, inputCls, labelCls } from '@/components/ui';
import { DemoState } from '@/components/demo-state';
import { getDataContext, isOwner } from '@/lib/session';
import { formatDateTime } from '@/lib/time';

const ROLE_DESC: Record<string, string> = {
  owner: 'Full access, including AI settings, knowledge base and team',
  receptionist: 'Manage chats, patients and appointments',
  staff: 'Read chats and patients, reply and add notes',
};

export default async function TeamPage() {
  const ctx = await getDataContext();
  if (!ctx) return <><PageHeader title="Team Management" /><DemoState title="Team Management" /></>;

  const { supabase, clinic, user, role } = ctx;
  const owner = isOwner(role);
  const { data: members, error } = await supabase
    .from('clinic_members')
    .select('user_id, role, created_at, profile:profiles!user_id(full_name)')
    .eq('clinic_id', clinic.id)
    .order('created_at', { ascending: true });

  return (
    <>
      <PageHeader title="Team Management" description="Roles control what each person can see and change. Permissions are enforced on the server." />
      {error && <Notice tone="red" title="Could not load team">{error.message}</Notice>}
      {!owner && <Notice tone="blue" title="Read-only">Only owners can manage the team.</Notice>}

      {owner && (
        <Card className="mb-6">
          <CardHeader title="Add a team member" description="The person must already have a ReceptionAI account. Ask them to sign up first." />
          <div className="p-5">
            <ActionForm action={addTeamMemberAction} submitLabel="Add member" pendingLabel="Adding…" resetOnSuccess>
              <div className="grid gap-4 md:grid-cols-[1fr_220px]">
                <div>
                  <label className={labelCls} htmlFor="email">Email</label>
                  <input id="email" name="email" type="email" required className={inputCls} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="role">Role</label>
                  <select id="role" name="role" defaultValue="receptionist" className={inputCls}>
                    <option value="receptionist">Receptionist</option>
                    <option value="staff">Staff</option>
                    <option value="owner">Owner</option>
                  </select>
                </div>
              </div>
            </ActionForm>
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="Members" description={`${(members ?? []).length} in ${clinic.name}`} />
        {(members ?? []).length === 0 ? (
          <EmptyState icon={Users} title="No members found" />
        ) : (
          <ul className="divide-y divide-slate-100">
            {(members ?? []).map((m: any) => {
              const isMe = m.user_id === user.id;
              return (
                <li key={m.user_id} className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center md:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900">
                      {m.profile?.full_name ?? 'Unnamed member'} {isMe && <span className="text-xs text-slate-500">(you)</span>}
                    </p>
                    <p className="text-xs text-slate-500">{ROLE_DESC[m.role]} · joined {formatDateTime(m.created_at, clinic.timezone)}</p>
                  </div>
                  {owner && !isMe ? (
                    <form action={updateMemberRoleAction} className="flex items-center gap-2">
                      <input type="hidden" name="user_id" value={m.user_id} />
                      <select name="role" defaultValue={m.role} className={inputCls + ' w-44'} aria-label="Change role">
                        <option value="owner">Owner</option>
                        <option value="receptionist">Receptionist</option>
                        <option value="staff">Staff</option>
                      </select>
                      <button type="submit" className={buttonCls('secondary', 'sm')}>Update</button>
                    </form>
                  ) : (
                    <Badge tone="teal">{m.role}</Badge>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
