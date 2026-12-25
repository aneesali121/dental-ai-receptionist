create extension if not exists "pgcrypto";

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table clinics (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text,
  phone text,
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create type clinic_role as enum ('owner', 'receptionist', 'staff');

create table clinic_members (
  clinic_id uuid not null references clinics(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role clinic_role not null default 'staff',
  created_at timestamptz not null default now(),
  primary key (clinic_id, user_id)
);

create table patients (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  full_name text not null,
  email text,
  phone text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index patients_clinic_idx on patients(clinic_id);

create table services (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  name text not null,
  description text,
  duration_minutes int not null check (duration_minutes > 0),
  price numeric(10,2),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index services_clinic_idx on services(clinic_id);

create type conversation_status as enum ('open', 'pending', 'resolved');
create type handler_type as enum ('ai', 'human');

create table conversations (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  patient_id uuid references patients(id) on delete set null,
  status conversation_status not null default 'open',
  handler handler_type not null default 'ai',
  assigned_to uuid references auth.users(id) on delete set null,
  unread_count int not null default 0,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversations_clinic_idx on conversations(clinic_id, last_message_at desc);

create type message_sender as enum ('patient', 'ai', 'staff', 'system');

create table messages (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  sender message_sender not null,
  sender_user_id uuid references auth.users(id) on delete set null,
  body text not null check (char_length(body) <= 4000),
  created_at timestamptz not null default now()
);
create index messages_conversation_idx on messages(conversation_id, created_at);

create type appointment_status as enum ('pending', 'confirmed', 'completed', 'cancelled', 'no_show');

create table appointments (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  patient_id uuid not null references patients(id) on delete cascade,
  service_id uuid references services(id) on delete set null,
  reference text not null unique,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status appointment_status not null default 'pending',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index appointments_clinic_time_idx on appointments(clinic_id, starts_at);

create table knowledge_base (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  title text not null,
  content text not null,
  category text not null default 'general',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index knowledge_base_clinic_idx on knowledge_base(clinic_id);

create table ai_settings (
  clinic_id uuid primary key references clinics(id) on delete cascade,
  enabled boolean not null default true,
  provider text not null default 'anthropic',
  model text not null default 'claude-haiku-4-5',
  system_instructions text,
  welcome_message text not null default 'Hello! Welcome to our clinic. How can I help you today?',
  max_response_tokens int not null default 400 check (max_response_tokens between 50 and 2000),
  updated_at timestamptz not null default now()
);

create table internal_notes (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete cascade,
  patient_id uuid references patients(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);

-- Double-booking prevention: no two active appointments may overlap for the same clinic.
create extension if not exists btree_gist;
alter table appointments add constraint appointments_no_overlap
  exclude using gist (
    clinic_id with =,
    tstzrange(starts_at, ends_at) with &&
  ) where (status in ('pending', 'confirmed'));

-- Helper: is the current user a member of a clinic with one of the given roles?
create or replace function public.has_clinic_role(p_clinic uuid, p_roles clinic_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from clinic_members m
    where m.clinic_id = p_clinic and m.user_id = auth.uid() and m.role = any(p_roles)
  );
$$;

alter table profiles enable row level security;
alter table clinics enable row level security;
alter table clinic_members enable row level security;
alter table patients enable row level security;
alter table services enable row level security;
alter table conversations enable row level security;
alter table messages enable row level security;
alter table appointments enable row level security;
alter table knowledge_base enable row level security;
alter table ai_settings enable row level security;
alter table internal_notes enable row level security;

create policy "own profile" on profiles for all using (id = auth.uid()) with check (id = auth.uid());
create policy "members read clinic" on clinics for select using (public.has_clinic_role(id, array['owner','receptionist','staff']::clinic_role[]));
create policy "members read membership" on clinic_members for select using (user_id = auth.uid());
create policy "staff manage patients" on patients for all
  using (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]))
  with check (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]));
create policy "staff read services" on services for select using (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]));
create policy "owner manages services" on services for all
  using (public.has_clinic_role(clinic_id, array['owner']::clinic_role[]))
  with check (public.has_clinic_role(clinic_id, array['owner']::clinic_role[]));
create policy "staff read conversations" on conversations for select using (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]));
create policy "staff update conversations" on conversations for update using (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]));
create policy "staff read messages" on messages for select using (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]));
create policy "staff manage appointments" on appointments for all
  using (public.has_clinic_role(clinic_id, array['owner','receptionist']::clinic_role[]))
  with check (public.has_clinic_role(clinic_id, array['owner','receptionist']::clinic_role[]));
create policy "staff read appointments" on appointments for select using (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]));
create policy "staff read knowledge" on knowledge_base for select using (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]));
create policy "owner manages knowledge" on knowledge_base for all
  using (public.has_clinic_role(clinic_id, array['owner']::clinic_role[]))
  with check (public.has_clinic_role(clinic_id, array['owner']::clinic_role[]));
create policy "owner manages ai settings" on ai_settings for all
  using (public.has_clinic_role(clinic_id, array['owner']::clinic_role[]))
  with check (public.has_clinic_role(clinic_id, array['owner']::clinic_role[]));
create policy "staff manage notes" on internal_notes for all
  using (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]))
  with check (public.has_clinic_role(clinic_id, array['owner','receptionist','staff']::clinic_role[]));
-- Public chat writes go through server routes using the service role key, never direct anon writes.
