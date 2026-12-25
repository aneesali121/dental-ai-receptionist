'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { getSession, type Role } from '@/lib/session';
import { isValidTimezone, zonedDateToUtc } from '@/lib/time';
import type { ActionState } from '@/components/action-form';

const fail = (error: string): ActionState => ({ ok: false, error });
const ok = (message?: string): ActionState => ({ ok: true, message });

async function safe(fn: () => Promise<ActionState>): Promise<ActionState> {
  try {
    return await fn();
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
  }
}

/** Resolves the signed-in user's clinic and a server-side Supabase client. Throws if unavailable. */
async function clinicContext() {
  const s = await getSession();
  if (!s.configured) throw new Error('Database is not connected. Add Supabase environment variables.');
  if (!s.user) throw new Error('You must be signed in.');
  if (!s.clinic) throw new Error('No clinic is set up for this account.');
  return { supabase: await createClient(), clinic: s.clinic, userId: s.user.id, role: s.clinic.role as Role };
}

function requireRole(role: Role, allowed: Role[]) {
  if (!allowed.includes(role)) throw new Error('You do not have permission to do that.');
}

const uuid = z.string().uuid('Invalid id');
const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((v) => (v ? v : null));

// ---------- Auth ----------

export async function signInAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await safe(async () => {
    const email = String(formData.get('email') ?? '').trim();
    const password = String(formData.get('password') ?? '');
    if (!email || !password) return fail('Enter your email and password.');
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return fail(error.message);
    return ok();
  });
  if (result?.ok) redirect('/overview');
  return result;
}

export async function signUpAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let signedIn = false;
  const result = await safe(async () => {
    const schema = z.object({
      name: z.string().trim().min(2, 'Enter your name').max(100),
      email: z.string().trim().email('Enter a valid email'),
      password: z.string().min(8, 'Use at least 8 characters').max(72),
    });
    const parsed = schema.safeParse({
      name: formData.get('name'),
      email: formData.get('email'),
      password: formData.get('password'),
    });
    if (!parsed.success) return fail(parsed.error.issues[0].message);

    const supabase = await createClient();
    const { data, error } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: { data: { full_name: parsed.data.name } },
    });
    if (error) return fail(error.message);
    if (data.session) {
      signedIn = true;
      return ok();
    }
    return ok('Account created. Check your email to confirm, then sign in.');
  });
  if (signedIn) redirect('/onboarding');
  return result;
}

export async function signOutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect('/login');
}

export async function createClinicAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let created = false;
  const result = await safe(async () => {
    const name = z.string().trim().min(2, 'Enter your clinic name').max(120).safeParse(formData.get('name'));
    if (!name.success) return fail(name.error.issues[0].message);
    const supabase = await createClient();
    const { error } = await supabase.rpc('create_clinic_for_current_user', { p_name: name.data });
    if (error) return fail(error.message);
    created = true;
    return ok();
  });
  if (created) redirect('/overview');
  return result;
}

// ---------- Inbox ----------

export async function sendMessageAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return safe(async () => {
    const { supabase, clinic, userId, role } = await clinicContext();
    requireRole(role, ['owner', 'receptionist', 'staff']);
    const conversationId = uuid.parse(formData.get('conversationId'));
    const body = z.string().trim().min(1, 'Message cannot be empty').max(2000).parse(formData.get('body'));

    const { data: convo, error: cErr } = await supabase
      .from('conversations')
      .select('id, assigned_to')
      .eq('id', conversationId)
      .maybeSingle();
    if (cErr || !convo) return fail('Conversation not found.');

    const { error } = await supabase.from('messages').insert({
      clinic_id: clinic.id,
      conversation_id: conversationId,
      sender: 'staff',
      sender_user_id: userId,
      body,
    });
    if (error) return fail(error.message);

    // A human reply is a takeover: the AI stops replying until staff re-enable it.
    await supabase
      .from('conversations')
      .update({
        handler: 'human',
        assigned_to: convo.assigned_to ?? userId,
        unread_count: 0,
        last_message_at: new Date().toISOString(),
      })
      .eq('id', conversationId);

    revalidatePath('/inbox');
    return ok();
  });
}

export async function setConversationStatus(formData: FormData) {
  const { supabase, role } = await clinicContext();
  requireRole(role, ['owner', 'receptionist', 'staff']);
  const id = uuid.parse(formData.get('id'));
  const status = z.enum(['open', 'pending', 'resolved']).parse(formData.get('status'));
  const { error } = await supabase.from('conversations').update({ status }).eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/inbox');
  revalidatePath('/conversations');
}

export async function setConversationHandler(formData: FormData) {
  const { supabase, userId, role } = await clinicContext();
  requireRole(role, ['owner', 'receptionist', 'staff']);
  const id = uuid.parse(formData.get('id'));
  const handler = z.enum(['ai', 'human']).parse(formData.get('handler'));
  // Human takeover assigns the conversation to the staff member who took it over.
  const patch = handler === 'human' ? { handler, assigned_to: userId } : { handler };
  const { error } = await supabase.from('conversations').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/inbox');
}

export async function markConversationRead(formData: FormData) {
  const { supabase, role } = await clinicContext();
  requireRole(role, ['owner', 'receptionist', 'staff']);
  const id = uuid.parse(formData.get('id'));
  await supabase.from('conversations').update({ unread_count: 0 }).eq('id', id);
  revalidatePath('/inbox');
}

export async function addInternalNote(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return safe(async () => {
    const { supabase, clinic, userId, role } = await clinicContext();
    requireRole(role, ['owner', 'receptionist', 'staff']);
    const conversationId = uuid.parse(formData.get('conversationId'));
    const body = z.string().trim().min(1, 'Note cannot be empty').max(2000).parse(formData.get('body'));
    const { error } = await supabase.from('internal_notes').insert({
      clinic_id: clinic.id,
      conversation_id: conversationId,
      author_id: userId,
      body,
    });
    if (error) return fail(error.message);
    revalidatePath('/inbox');
    return ok('Note saved (not visible to patients).');
  });
}

// ---------- Patients ----------

const patientSchema = z.object({
  full_name: z.string().trim().min(2, 'Enter the patient name').max(120),
  email: z.string().trim().email('Enter a valid email').max(160).or(z.literal('')).transform((v) => v || null),
  phone: z.string().trim().max(40).or(z.literal('')).transform((v) => v || null),
  notes: z.string().trim().max(4000).or(z.literal('')).transform((v) => v || null),
});

function patientInput(formData: FormData) {
  return patientSchema.safeParse({
    full_name: formData.get('full_name'),
    email: formData.get('email') ?? '',
    phone: formData.get('phone') ?? '',
    notes: formData.get('notes') ?? '',
  });
}

export async function createPatientAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return safe(async () => {
    const { supabase, clinic, role } = await clinicContext();
    requireRole(role, ['owner', 'receptionist', 'staff']);
    const parsed = patientInput(formData);
    if (!parsed.success) return fail(parsed.error.issues[0].message);
    const { error } = await supabase.from('patients').insert({ ...parsed.data, clinic_id: clinic.id });
    if (error) return fail(error.message);
    revalidatePath('/patients');
    return ok('Patient added.');
  });
}

export async function updatePatientAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return safe(async () => {
    const { supabase, role } = await clinicContext();
    requireRole(role, ['owner', 'receptionist', 'staff']);
    const id = uuid.parse(formData.get('id'));
    const parsed = patientInput(formData);
    if (!parsed.success) return fail(parsed.error.issues[0].message);
    const { error } = await supabase.from('patients').update(parsed.data).eq('id', id);
    if (error) return fail(error.message);
    revalidatePath(`/patients/${id}`);
    revalidatePath('/patients');
    return ok('Patient details saved.');
  });
}

// ---------- Appointments ----------

const APPOINTMENT_OVERLAP = '23P01';

function overlapMessage(err: { code?: string; message: string }) {
  return err.code === APPOINTMENT_OVERLAP
    ? 'That time overlaps another active appointment. Choose a different time.'
    : err.message;
}

function randomReference() {
  return 'APT-' + Math.random().toString(36).slice(2, 8).toUpperCase();
}

export async function createAppointmentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return safe(async () => {
    const { supabase, clinic, role } = await clinicContext();
    requireRole(role, ['owner', 'receptionist']);
    const schema = z.object({
      patient_id: uuid,
      service_id: z.string().uuid().optional().or(z.literal('')).transform((v) => v || null),
      starts_local: z.string().min(16, 'Choose a date and time'),
      notes: optionalText(2000),
    });
    const parsed = schema.safeParse({
      patient_id: formData.get('patient_id'),
      service_id: formData.get('service_id') ?? '',
      starts_local: formData.get('starts_local'),
      notes: formData.get('notes') ?? '',
    });
    if (!parsed.success) return fail(parsed.error.issues[0].message);

    let duration = 30;
    if (parsed.data.service_id) {
      const { data: svc } = await supabase.from('services').select('duration_minutes').eq('id', parsed.data.service_id).maybeSingle();
      if (svc?.duration_minutes) duration = svc.duration_minutes;
    }
    const starts = zonedDateToUtc(parsed.data.starts_local, clinic.timezone);
    const ends = new Date(starts.getTime() + duration * 60_000);

    const { error } = await supabase.from('appointments').insert({
      clinic_id: clinic.id,
      patient_id: parsed.data.patient_id,
      service_id: parsed.data.service_id,
      reference: randomReference(),
      starts_at: starts.toISOString(),
      ends_at: ends.toISOString(),
      status: 'confirmed',
      notes: parsed.data.notes,
    });
    if (error) return fail(overlapMessage(error));
    revalidatePath('/appointments');
    revalidatePath('/overview');
    return ok('Appointment booked and confirmed.');
  });
}

export async function updateAppointmentStatus(formData: FormData) {
  const { supabase, role } = await clinicContext();
  requireRole(role, ['owner', 'receptionist']);
  const id = uuid.parse(formData.get('id'));
  const status = z.enum(['pending', 'confirmed', 'completed', 'cancelled', 'no_show']).parse(formData.get('status'));
  const { error } = await supabase.from('appointments').update({ status }).eq('id', id);
  if (error) throw new Error(overlapMessage(error));
  revalidatePath('/appointments');
  revalidatePath('/overview');
}

export async function rescheduleAppointmentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return safe(async () => {
    const { supabase, clinic, role } = await clinicContext();
    requireRole(role, ['owner', 'receptionist']);
    const id = uuid.parse(formData.get('id'));
    const starts_local = z.string().min(16, 'Choose a date and time').parse(formData.get('starts_local'));
    const duration = z.coerce.number().int().min(5).max(480).parse(formData.get('duration_minutes') ?? 30);
    const starts = zonedDateToUtc(starts_local, clinic.timezone);
    const ends = new Date(starts.getTime() + duration * 60_000);
    const { error } = await supabase
      .from('appointments')
      .update({ starts_at: starts.toISOString(), ends_at: ends.toISOString() })
      .eq('id', id);
    if (error) return fail(overlapMessage(error));
    revalidatePath('/appointments');
    return ok('Appointment rescheduled.');
  });
}

// ---------- Knowledge base ----------

const knowledgeSchema = z.object({
  title: z.string().trim().min(2, 'Enter a title').max(160),
  category: z.string().trim().min(2).max(60).or(z.literal('')).transform((v) => v || 'general'),
  content: z.string().trim().min(10, 'Add some content').max(10000),
});

export async function createKnowledgeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return safe(async () => {
    const { supabase, clinic, role } = await clinicContext();
    requireRole(role, ['owner']);
    const parsed = knowledgeSchema.safeParse({
      title: formData.get('title'),
      category: formData.get('category') ?? '',
      content: formData.get('content'),
    });
    if (!parsed.success) return fail(parsed.error.issues[0].message);
    const { error } = await supabase.from('knowledge_base').insert({ ...parsed.data, clinic_id: clinic.id });
    if (error) return fail(error.message);
    revalidatePath('/knowledge-base');
    return ok('Entry added.');
  });
}

export async function updateKnowledgeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return safe(async () => {
    const { supabase, role } = await clinicContext();
    requireRole(role, ['owner']);
    const id = uuid.parse(formData.get('id'));
    const parsed = knowledgeSchema.safeParse({
      title: formData.get('title'),
      category: formData.get('category') ?? '',
      content: formData.get('content'),
    });
    if (!parsed.success) return fail(parsed.error.issues[0].message);
    const { error } = await supabase
      .from('knowledge_base')
      .update({ ...parsed.data, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) return fail(error.message);
    revalidatePath('/knowledge-base');
    return ok('Entry updated.');
  });
}

export async function deleteKnowledgeAction(formData: FormData) {
  const { supabase, role } = await clinicContext();
  requireRole(role, ['owner']);
  const id = uuid.parse(formData.get('id'));
  const { error } = await supabase.from('knowledge_base').delete().eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/knowledge-base');
}

// ---------- AI configuration ----------

export async function saveAiSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return safe(async () => {
    const { supabase, clinic, role } = await clinicContext();
    requireRole(role, ['owner']);
    const schema = z.object({
      provider: z.enum(['anthropic', 'groq']),
      model: z.string().trim().min(3, 'Enter a model name').max(80),
      system_instructions: z.string().trim().max(4000).or(z.literal('')).transform((v) => v || null),
      welcome_message: z.string().trim().min(1, 'Enter a welcome message').max(500),
      max_response_tokens: z.coerce.number().int().min(50).max(2000),
    });
    const parsed = schema.safeParse({
      provider: formData.get('provider'),
      model: formData.get('model'),
      system_instructions: formData.get('system_instructions') ?? '',
      welcome_message: formData.get('welcome_message'),
      max_response_tokens: formData.get('max_response_tokens'),
    });
    if (!parsed.success) return fail(parsed.error.issues[0].message);
    const enabled = formData.get('enabled') === 'on';
    const { error } = await supabase
      .from('ai_settings')
      .upsert(
        { clinic_id: clinic.id, enabled, ...parsed.data, updated_at: new Date().toISOString() },
        { onConflict: 'clinic_id' },
      );
    if (error) return fail(error.message);
    revalidatePath('/ai-settings');
    return ok('AI configuration saved.');
  });
}

// ---------- Clinic settings & team ----------


const WEEK_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/** Reads hours_mon..hours_sun fields ("09:00-17:00", or blank/"closed"). Throws a readable error on bad input. */
function parseOpeningHours(formData: FormData): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const day of WEEK_DAYS) {
    const raw = String(formData.get(`hours_${day}`) ?? '').trim();
    if (!raw || raw.toLowerCase() === 'closed') {
      out[day] = null;
      continue;
    }
    const m = /^(\d{2}):(\d{2})\s*[-–]\s*(\d{2}):(\d{2})$/.exec(raw);
    const h1 = m ? Number(m[1]) : NaN, mi1 = m ? Number(m[2]) : NaN, h2 = m ? Number(m[3]) : NaN, mi2 = m ? Number(m[4]) : NaN;
    if (!m || h1 > 23 || h2 > 23 || mi1 > 59 || mi2 > 59 || h2 * 60 + mi2 <= h1 * 60 + mi1) {
      throw new Error(`Opening hours for ${day} must look like 09:00-17:00, or be "closed".`);
    }
    out[day] = `${m[1]}:${m[2]}-${m[3]}:${m[4]}`;
  }
  return out;
}

export async function saveClinicAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return safe(async () => {
    const { supabase, clinic, role } = await clinicContext();
    requireRole(role, ['owner']);
    const schema = z.object({
      name: z.string().trim().min(2, 'Enter the clinic name').max(120),
      address: z.string().trim().max(300).or(z.literal('')).transform((v) => v || null),
      phone: z.string().trim().max(40).or(z.literal('')).transform((v) => v || null),
      email: z.string().trim().email('Enter a valid email').or(z.literal('')).transform((v) => v || null),
      timezone: z.string().trim().refine(isValidTimezone, 'Enter a valid IANA timezone, e.g. Europe/London'),
    });
    const parsed = schema.safeParse({
      name: formData.get('name'),
      address: formData.get('address') ?? '',
      phone: formData.get('phone') ?? '',
      email: formData.get('email') ?? '',
      timezone: formData.get('timezone'),
    });
    if (!parsed.success) return fail(parsed.error.issues[0].message);
    const openingHours = parseOpeningHours(formData);
    const { error } = await supabase.from('clinics').update({ ...parsed.data, opening_hours: openingHours }).eq('id', clinic.id);
    if (error) return fail(error.message);
    revalidatePath('/settings');
    revalidatePath('/overview');
    return ok('Clinic details saved.');
  });
}

export async function addTeamMemberAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return safe(async () => {
    const { supabase, clinic, role } = await clinicContext();
    requireRole(role, ['owner']);
    const schema = z.object({
      email: z.string().trim().email('Enter a valid email'),
      role: z.enum(['owner', 'receptionist', 'staff']),
    });
    const parsed = schema.safeParse({ email: formData.get('email'), role: formData.get('role') });
    if (!parsed.success) return fail(parsed.error.issues[0].message);
    const { error } = await supabase.rpc('add_clinic_member', {
      p_clinic: clinic.id,
      p_email: parsed.data.email,
      p_role: parsed.data.role,
    });
    if (error) return fail(error.message);
    revalidatePath('/team');
    return ok('Team member added.');
  });
}

export async function updateMemberRoleAction(formData: FormData) {
  const { supabase, clinic, userId, role } = await clinicContext();
  requireRole(role, ['owner']);
  const memberId = uuid.parse(formData.get('user_id'));
  const newRole = z.enum(['owner', 'receptionist', 'staff']).parse(formData.get('role'));
  if (memberId === userId && newRole !== 'owner') throw new Error('You cannot remove your own owner role.');
  const { error } = await supabase
    .from('clinic_members')
    .update({ role: newRole })
    .eq('clinic_id', clinic.id)
    .eq('user_id', memberId);
  if (error) throw new Error(error.message);
  revalidatePath('/team');
}
