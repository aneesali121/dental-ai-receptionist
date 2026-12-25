-- 0003: AI receptionist engine support.

-- Weekly opening hours used to compute bookable slots. Values are "HH:mm-HH:mm" or null (closed).
alter table clinics add column if not exists opening_hours jsonb not null default
  '{"mon":"09:00-17:00","tue":"09:00-17:00","wed":"09:00-17:00","thu":"09:00-17:00","fri":"09:00-17:00","sat":"09:00-13:00","sun":null}'::jsonb;

-- Visitor sessions: each conversation is tied to a secret token held by the visitor (only its hash is stored).
alter table conversations
  add column if not exists visitor_token_hash text,
  add column if not exists visitor_name text,
  add column if not exists verified_patient_id uuid references patients(id) on delete set null,
  add column if not exists verify_attempts int not null default 0;
create index if not exists conversations_token_idx on conversations(visitor_token_hash);

-- AI and system notes have no human author.
alter table internal_notes alter column author_id drop not null;
alter table internal_notes add column if not exists source text not null default 'staff';

create index if not exists patients_clinic_email_idx on patients (clinic_id, lower(email));

-- Move the default model to the current Haiku.
update ai_settings set model = 'claude-haiku-5-5' where model = 'claude-haiku-4-5';
alter table ai_settings alter column model set default 'claude-haiku-5-5';
