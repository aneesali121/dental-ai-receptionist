import { randomBytes } from 'crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { AdminClient } from '@/lib/supabase/admin';
import { parseContact, phonesMatch } from '@/lib/chat/security';
import { zonedDateToUtc } from '@/lib/time';
import { getAvailableSlots, type OpeningHours } from './availability';

/**
 * Tools the model may call. Every implementation takes clinic and conversation identity from the
 * server-side context, never from model output, and enforces identity checks before changing data.
 */

export interface ToolContext {
  admin: AdminClient;
  clinic: { id: string; name: string; timezone: string; opening_hours: OpeningHours };
  conversationId: string;
}

const OPEN_STATUSES = ['pending', 'confirmed'];
const VERIFY_ATTEMPT_LIMIT = 5;
const PG_EXCLUSION_VIOLATION = '23P01';

export const TOOL_DEFINITIONS: Anthropic.Tool[] = [
  {
    name: 'list_services',
    description: 'List the clinic\'s active dental services with duration and price (price is "not listed" when the clinic has not provided one).',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_availability',
    description: 'Get free appointment start times on one clinic-local date. Always call this before offering times. Returns "HH:mm" values in clinic time.',
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Clinic-local date, YYYY-MM-DD' },
        service_id: { type: 'string', description: 'Service id from list_services (optional; determines slot length)' },
      },
      required: ['date'],
    },
  },
  {
    name: 'book_appointment',
    description: 'Create a confirmed appointment. Only call after the patient has chosen a date, time and service, and given their full name and an email or phone number. Returns the real booking reference.',
    input_schema: {
      type: 'object',
      properties: {
        service_id: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD in clinic time' },
        time: { type: 'string', description: 'HH:mm in clinic time' },
        full_name: { type: 'string' },
        contact: { type: 'string', description: 'Email address or phone number' },
        notes: { type: 'string' },
      },
      required: ['service_id', 'date', 'time', 'full_name', 'contact'],
    },
  },
  {
    name: 'verify_patient',
    description: 'Verify the patient owns an existing booking before viewing, changing or cancelling it. Needs the booking reference and the email or phone used when booking.',
    input_schema: {
      type: 'object',
      properties: {
        appointment_reference: { type: 'string' },
        contact: { type: 'string', description: 'Email or phone used for the booking' },
      },
      required: ['appointment_reference', 'contact'],
    },
  },
  {
    name: 'list_my_appointments',
    description: 'List upcoming appointments for the verified patient. Requires verify_patient to have succeeded.',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'reschedule_appointment',
    description: 'Move a verified patient\'s appointment to a new date and time. Requires verify_patient to have succeeded and the patient to have chosen a new slot.',
    input_schema: {
      type: 'object',
      properties: {
        appointment_reference: { type: 'string' },
        date: { type: 'string', description: 'New date, YYYY-MM-DD in clinic time' },
        time: { type: 'string', description: 'New start time, HH:mm in clinic time' },
      },
      required: ['appointment_reference', 'date', 'time'],
    },
  },
  {
    name: 'cancel_appointment',
    description: 'Cancel a verified patient\'s appointment. Only call after the patient has explicitly confirmed they want to cancel.',
    input_schema: {
      type: 'object',
      properties: { appointment_reference: { type: 'string' } },
      required: ['appointment_reference'],
    },
  },
  {
    name: 'request_human',
    description: 'Hand the conversation to clinic staff. Use when the patient asks for a person, or when you cannot help safely.',
    input_schema: {
      type: 'object',
      properties: { reason: { type: 'string', description: 'Short reason for the handoff' } },
      required: ['reason'],
    },
  },
];

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const timeSchema = z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm');
const refSchema = z.string().trim().min(4).max(20).transform((s) => s.toUpperCase());

const SCHEMAS = {
  list_services: z.object({}).passthrough(),
  get_availability: z.object({ date: dateSchema, service_id: z.string().uuid().optional() }),
  book_appointment: z.object({
    service_id: z.string().uuid(),
    date: dateSchema,
    time: timeSchema,
    full_name: z.string().trim().min(2).max(120),
    contact: z.string().trim().min(5).max(160),
    notes: z.string().trim().max(500).optional(),
  }),
  verify_patient: z.object({ appointment_reference: refSchema, contact: z.string().trim().min(5).max(160) }),
  list_my_appointments: z.object({}).passthrough(),
  reschedule_appointment: z.object({ appointment_reference: refSchema, date: dateSchema, time: timeSchema }),
  cancel_appointment: z.object({ appointment_reference: refSchema }),
  request_human: z.object({ reason: z.string().trim().min(3).max(300) }),
} as const;

export async function executeTool(name: string, rawInput: unknown, ctx: ToolContext): Promise<unknown> {
  const schema = SCHEMAS[name as keyof typeof SCHEMAS];
  if (!schema) return { error: 'unknown_tool' };
  const parsed = schema.safeParse(rawInput ?? {});
  if (!parsed.success) return { error: 'invalid_input', message: parsed.error.issues[0]?.message ?? 'Invalid input' };

  try {
    switch (name) {
      case 'list_services':
        return listServices(ctx);
      case 'get_availability':
        return getAvailability(ctx, parsed.data as z.infer<typeof SCHEMAS.get_availability>);
      case 'book_appointment':
        return bookAppointment(ctx, parsed.data as z.infer<typeof SCHEMAS.book_appointment>);
      case 'verify_patient':
        return verifyPatient(ctx, parsed.data as z.infer<typeof SCHEMAS.verify_patient>);
      case 'list_my_appointments':
        return listMyAppointments(ctx);
      case 'reschedule_appointment':
        return rescheduleAppointment(ctx, parsed.data as z.infer<typeof SCHEMAS.reschedule_appointment>);
      case 'cancel_appointment':
        return cancelAppointment(ctx, parsed.data as z.infer<typeof SCHEMAS.cancel_appointment>);
      case 'request_human':
        return requestHuman(ctx, parsed.data as z.infer<typeof SCHEMAS.request_human>);
      default:
        return { error: 'unknown_tool' };
    }
  } catch (err) {
    console.error('[ai-tool] failed', name, err instanceof Error ? err.message : err);
    return { error: 'tool_failed', message: 'The booking system could not complete that step. Ask the patient to try again shortly, or offer a handoff to staff.' };
  }
}

// ---------- helpers ----------

async function loadConversation(ctx: ToolContext) {
  const { data } = await ctx.admin
    .from('conversations')
    .select('id, patient_id, verified_patient_id, verify_attempts, visitor_name')
    .eq('id', ctx.conversationId)
    .eq('clinic_id', ctx.clinic.id)
    .maybeSingle();
  if (!data) throw new Error('conversation not found');
  return data as {
    id: string;
    patient_id: string | null;
    verified_patient_id: string | null;
    verify_attempts: number;
    visitor_name: string | null;
  };
}

function generateReference(): string {
  return 'APT-' + randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
}

function displayTime(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

async function serviceFor(ctx: ToolContext, serviceId: string) {
  const { data } = await ctx.admin
    .from('services')
    .select('id, name, duration_minutes')
    .eq('id', serviceId)
    .eq('clinic_id', ctx.clinic.id)
    .eq('active', true)
    .maybeSingle();
  return data as { id: string; name: string; duration_minutes: number } | null;
}

async function slotsFor(ctx: ToolContext, date: string, duration: number, excludeId?: string) {
  return getAvailableSlots(ctx.admin, ctx.clinic, date, duration, excludeId);
}

async function requireVerified(ctx: ToolContext) {
  const conv = await loadConversation(ctx);
  if (!conv.verified_patient_id) {
    return { error: 'not_verified', message: 'Verify the patient first with verify_patient (booking reference and email or phone).' } as const;
  }
  return { conv } as const;
}

async function findOwnedAppointment(ctx: ToolContext, reference: string, patientId: string) {
  const { data } = await ctx.admin
    .from('appointments')
    .select('id, reference, starts_at, ends_at, status, service_id, services(name, duration_minutes)')
    .eq('clinic_id', ctx.clinic.id)
    .eq('reference', reference)
    .eq('patient_id', patientId)
    .maybeSingle();
  return data as any | null;
}

// ---------- tools ----------

async function listServices(ctx: ToolContext) {
  const { data, error } = await ctx.admin
    .from('services')
    .select('id, name, description, duration_minutes, price')
    .eq('clinic_id', ctx.clinic.id)
    .eq('active', true)
    .order('name');
  if (error) throw error;
  return {
    services: (data ?? []).map((s: any) => ({
      id: s.id,
      name: s.name,
      description: s.description ?? null,
      duration_minutes: s.duration_minutes,
      price: s.price == null ? 'not listed' : String(s.price),
    })),
  };
}

async function getAvailability(ctx: ToolContext, input: { date: string; service_id?: string }) {
  let duration = 30;
  if (input.service_id) {
    const svc = await serviceFor(ctx, input.service_id);
    if (!svc) return { error: 'unknown_service', message: 'Call list_services and use a valid service_id.' };
    duration = svc.duration_minutes;
  }
  const slots = await slotsFor(ctx, input.date, duration);
  return {
    date: input.date,
    duration_minutes: duration,
    slots,
    note: slots.length === 0 ? 'No free times on this date (closed, fully booked, or outside the booking window). Ask for another date.' : undefined,
  };
}

async function bookAppointment(
  ctx: ToolContext,
  input: { service_id: string; date: string; time: string; full_name: string; contact: string; notes?: string },
) {
  const contact = parseContact(input.contact);
  if (!contact) return { error: 'invalid_contact', message: 'Ask for a valid email address or phone number.' };

  const svc = await serviceFor(ctx, input.service_id);
  if (!svc) return { error: 'unknown_service', message: 'Call list_services and use a valid service_id.' };

  const slots = await slotsFor(ctx, input.date, svc.duration_minutes);
  if (!slots.includes(input.time)) {
    return { error: 'slot_unavailable', message: 'That time is not available.', available_slots: slots.slice(0, 12) };
  }

  const conv = await loadConversation(ctx);
  const patientId = conv.verified_patient_id ?? conv.patient_id ?? (await findOrCreatePatient(ctx, input.full_name, contact));

  const startsAt = zonedDateToUtc(`${input.date}T${input.time}`, ctx.clinic.timezone);
  const endsAt = new Date(startsAt.getTime() + svc.duration_minutes * 60_000);
  const reference = generateReference();

  const { error } = await ctx.admin.from('appointments').insert({
    clinic_id: ctx.clinic.id,
    patient_id: patientId,
    service_id: svc.id,
    reference,
    starts_at: startsAt.toISOString(),
    ends_at: endsAt.toISOString(),
    status: 'confirmed',
    notes: input.notes ?? null,
  });

  if (error) {
    if (error.code === PG_EXCLUSION_VIOLATION) {
      // Someone else booked this slot between the check and the insert. Return fresh options.
      const fresh = await slotsFor(ctx, input.date, svc.duration_minutes);
      return { error: 'slot_unavailable', message: 'That time was just taken.', available_slots: fresh.slice(0, 12) };
    }
    throw error;
  }

  await ctx.admin
    .from('conversations')
    .update({ patient_id: patientId, visitor_name: input.full_name })
    .eq('id', ctx.conversationId);

  // Only this result may be used to tell the patient the booking is confirmed.
  return {
    booked: true,
    reference,
    service: svc.name,
    starts_display: displayTime(startsAt.toISOString(), ctx.clinic.timezone),
    clinic_name: ctx.clinic.name,
  };
}

async function findOrCreatePatient(ctx: ToolContext, fullName: string, contact: { kind: 'email' | 'phone'; value: string }) {
  if (contact.kind === 'email') {
    const { data } = await ctx.admin
      .from('patients')
      .select('id')
      .eq('clinic_id', ctx.clinic.id)
      .ilike('email', contact.value)
      .limit(1)
      .maybeSingle();
    if (data) return data.id as string;
  } else {
    const { data: candidates } = await ctx.admin
      .from('patients')
      .select('id, phone')
      .eq('clinic_id', ctx.clinic.id)
      .not('phone', 'is', null)
      .limit(1000);
    const hit = (candidates ?? []).find((p: any) => phonesMatch(p.phone, contact.value));
    if (hit) return hit.id as string;
  }

  const { data: created, error } = await ctx.admin
    .from('patients')
    .insert({
      clinic_id: ctx.clinic.id,
      full_name: fullName,
      email: contact.kind === 'email' ? contact.value : null,
      phone: contact.kind === 'phone' ? contact.value : null,
    })
    .select('id')
    .single();
  if (error) throw error;
  return created.id as string;
}

async function verifyPatient(ctx: ToolContext, input: { appointment_reference: string; contact: string }) {
  const conv = await loadConversation(ctx);
  if (conv.verify_attempts >= VERIFY_ATTEMPT_LIMIT) {
    return { verified: false, locked: true, message: 'Too many failed attempts. Offer a handoff to the team.' };
  }

  const contact = parseContact(input.contact);
  const { data: appt } = await ctx.admin
    .from('appointments')
    .select('id, patient_id, patients(full_name, email, phone)')
    .eq('clinic_id', ctx.clinic.id)
    .eq('reference', input.appointment_reference)
    .maybeSingle();

  const patient = (appt as any)?.patients;
  const matches =
    !!appt &&
    !!patient &&
    !!contact &&
    (contact.kind === 'email'
      ? (patient.email ?? '').trim().toLowerCase() === contact.value
      : phonesMatch(patient.phone ?? '', contact.value));

  if (!matches) {
    await ctx.admin
      .from('conversations')
      .update({ verify_attempts: conv.verify_attempts + 1 })
      .eq('id', ctx.conversationId);
    return { verified: false, message: 'Those details do not match a booking. Ask the patient to check the reference and contact details.' };
  }

  await ctx.admin
    .from('conversations')
    .update({ verified_patient_id: appt!.patient_id, patient_id: appt!.patient_id, verify_attempts: 0 })
    .eq('id', ctx.conversationId);

  return { verified: true, patient_first_name: String(patient.full_name).split(' ')[0] };
}

async function listMyAppointments(ctx: ToolContext) {
  const gate = await requireVerified(ctx);
  if ('error' in gate) return gate;
  const { data, error } = await ctx.admin
    .from('appointments')
    .select('reference, starts_at, status, services(name)')
    .eq('clinic_id', ctx.clinic.id)
    .eq('patient_id', gate.conv.verified_patient_id!)
    .in('status', OPEN_STATUSES)
    .gte('starts_at', new Date().toISOString())
    .order('starts_at', { ascending: true })
    .limit(20);
  if (error) throw error;
  return {
    appointments: (data ?? []).map((a: any) => ({
      reference: a.reference,
      service: a.services?.name ?? 'General visit',
      starts_display: displayTime(a.starts_at, ctx.clinic.timezone),
      status: a.status,
    })),
  };
}

async function rescheduleAppointment(ctx: ToolContext, input: { appointment_reference: string; date: string; time: string }) {
  const gate = await requireVerified(ctx);
  if ('error' in gate) return gate;
  const appt = await findOwnedAppointment(ctx, input.appointment_reference, gate.conv.verified_patient_id!);
  if (!appt) return { error: 'not_found', message: 'No appointment with that reference belongs to the verified patient.' };
  if (!OPEN_STATUSES.includes(appt.status)) return { error: 'not_active', message: `This appointment is ${appt.status} and cannot be changed.` };

  const duration = appt.services?.duration_minutes ?? Math.round((Date.parse(appt.ends_at) - Date.parse(appt.starts_at)) / 60_000);
  const slots = await slotsFor(ctx, input.date, duration, appt.id);
  if (!slots.includes(input.time)) {
    return { error: 'slot_unavailable', message: 'That time is not available.', available_slots: slots.slice(0, 12) };
  }

  const startsAt = zonedDateToUtc(`${input.date}T${input.time}`, ctx.clinic.timezone);
  const endsAt = new Date(startsAt.getTime() + duration * 60_000);
  const { error } = await ctx.admin
    .from('appointments')
    .update({ starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString() })
    .eq('id', appt.id);

  if (error) {
    if (error.code === PG_EXCLUSION_VIOLATION) {
      const fresh = await slotsFor(ctx, input.date, duration, appt.id);
      return { error: 'slot_unavailable', message: 'That time was just taken.', available_slots: fresh.slice(0, 12) };
    }
    throw error;
  }

  return {
    rescheduled: true,
    reference: appt.reference,
    service: appt.services?.name ?? 'General visit',
    starts_display: displayTime(startsAt.toISOString(), ctx.clinic.timezone),
  };
}

async function cancelAppointment(ctx: ToolContext, input: { appointment_reference: string }) {
  const gate = await requireVerified(ctx);
  if ('error' in gate) return gate;
  const appt = await findOwnedAppointment(ctx, input.appointment_reference, gate.conv.verified_patient_id!);
  if (!appt) return { error: 'not_found', message: 'No appointment with that reference belongs to the verified patient.' };
  if (!OPEN_STATUSES.includes(appt.status)) return { error: 'not_active', message: `This appointment is already ${appt.status}.` };

  const { error } = await ctx.admin.from('appointments').update({ status: 'cancelled' }).eq('id', appt.id);
  if (error) throw error;
  return { cancelled: true, reference: appt.reference, service: appt.services?.name ?? 'General visit' };
}

async function requestHuman(ctx: ToolContext, input: { reason: string }) {
  await ctx.admin
    .from('conversations')
    .update({ handler: 'human', status: 'pending' })
    .eq('id', ctx.conversationId)
    .eq('clinic_id', ctx.clinic.id);
  await ctx.admin.from('internal_notes').insert({
    clinic_id: ctx.clinic.id,
    conversation_id: ctx.conversationId,
    author_id: null,
    source: 'ai',
    body: `Patient requested a human. Reason: ${input.reason}`,
  });
  return { handed_off: true, message: 'A team member will reply in this conversation.' };
}

