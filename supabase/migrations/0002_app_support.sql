-- 0002: support for the Phase 2 application.
-- Adds clinic timezone, teammate visibility, staff write policies, member management,
-- profile auto-creation, foreign keys to profiles (for embedded queries), and realtime.

alter table clinics add column if not exists timezone text not null default 'UTC';

-- Backfill profiles for users created before the trigger existed.
insert into profiles (id, full_name)
select u.id, u.raw_user_meta_data->>'full_name' from auth.users u
on conflict (id) do nothing;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, new.raw_user_meta_data->>'full_name')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Point user references at profiles so PostgREST can embed names.
alter table conversations drop constraint if exists conversations_assigned_to_fkey;
alter table conversations add constraint conversations_assigned_to_fkey
  foreign key (assigned_to) references profiles(id) on delete set null;
alter table messages drop constraint if exists messages_sender_user_id_fkey;
alter table messages add constraint messages_sender_user_id_fkey
  foreign key (sender_user_id) references profiles(id) on delete set null;
alter table internal_notes drop constraint if exists internal_notes_author_id_fkey;
alter table internal_notes add constraint internal_notes_author_id_fkey
  foreign key (author_id) references profiles(id) on delete cascade;
alter table clinic_members drop constraint if exists clinic_members_user_id_fkey;
alter table clinic_members add constraint clinic_members_user_id_fkey
  foreign key (user_id) references profiles(id) on delete cascade;

-- Policies that the Phase 1 schema did not cover.
create policy "roster visible to members" on clinic_members for select
  using (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]));
create policy "owner manages members" on clinic_members for all
  using (public.has_clinic_role(clinic_id, array['owner']::clinic_role[]))
  with check (public.has_clinic_role(clinic_id, array['owner']::clinic_role[]));
create policy "teammates read profiles" on profiles for select
  using (exists (
    select 1 from clinic_members a join clinic_members b on a.clinic_id = b.clinic_id
    where a.user_id = auth.uid() and b.user_id = profiles.id
  ));
create policy "owner updates clinic" on clinics for update
  using (public.has_clinic_role(id, array['owner']::clinic_role[]))
  with check (public.has_clinic_role(id, array['owner']::clinic_role[]));
create policy "staff read ai settings" on ai_settings for select
  using (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]));
create policy "staff insert messages" on messages for insert
  with check (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]));
create policy "staff insert conversations" on conversations for insert
  with check (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]));

-- Bootstrap: the signed-in user creates a clinic and becomes its owner.
create or replace function public.create_clinic_for_current_user(p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  insert into clinics (name) values (trim(p_name)) returning id into v_id;
  insert into clinic_members (clinic_id, user_id, role) values (v_id, auth.uid(), 'owner');
  insert into ai_settings (clinic_id) values (v_id);
  return v_id;
end;
$$;

-- Owners add an existing account to their clinic by email.
create or replace function public.add_clinic_member(p_clinic uuid, p_email text, p_role clinic_role)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  if not public.has_clinic_role(p_clinic, array['owner']::clinic_role[]) then
    raise exception 'Only clinic owners can add members';
  end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if v_user is null then
    raise exception 'No account exists for that email. Ask them to sign up first.';
  end if;
  insert into clinic_members (clinic_id, user_id, role) values (p_clinic, v_user, p_role)
  on conflict (clinic_id, user_id) do update set role = excluded.role;
  return v_user;
end;
$$;

-- Realtime for the live inbox (RLS still applies to subscribers).
alter publication supabase_realtime add table public.messages;
alter publication supabase_realtime add table public.conversations;
