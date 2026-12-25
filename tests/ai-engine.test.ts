/**
 * Offline tests for the deterministic parts of the AI receptionist.
 * Run with: npm run test:ai
 * Database-backed behaviour (double-booking constraint, live Claude calls) is covered by the
 * end-to-end checklist in README.md because it needs real Supabase and Anthropic credentials.
 */
import assert from 'node:assert/strict';
import { detectEmergency, detectHumanRequest } from '../src/lib/chat/safety';
import { parseContact, phonesMatch, hashToken, tokenMatches, newVisitorToken, rateLimit } from '../src/lib/chat/security';
import { parseWindow, hoursForDate, getAvailableSlots, formatHours } from '../src/lib/booking/availability';
import { toClaudeMessages } from '../src/lib/ai/engine';
import { generateReply, AiUnavailableError } from '../src/lib/ai/engine';
import { addDays, todayKey, zonedDateToUtc } from '../src/lib/time';

let passed = 0;
function test(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`  ok  ${name}`);
    })
    .catch((err) => {
      console.error(`  FAIL ${name}\n       ${err instanceof Error ? err.message : err}`);
      process.exitCode = 1;
    });
}

/** Minimal chainable stand-in for the Supabase client. Resolves with the fixture for a table. */
function fakeAdmin(fixtures: Record<string, any[]>) {
  const calls: { table: string; filters: string[] }[] = [];
  const from = (table: string) => {
    const state = { table, filters: [] as string[] };
    calls.push(state);
    const builder: any = {
      select: () => builder,
      eq: (c: string, v: unknown) => (state.filters.push(`${c}=${v}`), builder),
      neq: (c: string, v: unknown) => (state.filters.push(`${c}!=${v}`), builder),
      in: () => builder,
      lt: () => builder,
      gt: () => builder,
      gte: () => builder,
      not: () => builder,
      ilike: () => builder,
      or: () => builder,
      order: () => builder,
      limit: () => builder,
      maybeSingle: () => Promise.resolve({ data: (fixtures[table] ?? [])[0] ?? null, error: null }),
      single: () => Promise.resolve({ data: (fixtures[table] ?? [])[0] ?? null, error: null }),
      then: (resolve: any) => resolve({ data: fixtures[table] ?? [], error: null }),
    };
    return builder;
  };
  return { from, calls } as any;
}

async function main() {
  console.log('Safety detection');
  await test('detects emergencies', () => {
    assert.equal(detectEmergency('I have severe tooth pain and my face is swollen'), true);
    assert.equal(detectEmergency('my gum bleeding won’t stop'.replace('’', "'")), true);
    assert.equal(detectEmergency('I think I had trouble breathing after the injection'), true);
  });
  await test('does not flag routine questions as emergencies', () => {
    assert.equal(detectEmergency('What are your opening hours?'), false);
    assert.equal(detectEmergency('I would like a teeth cleaning next week'), false);
  });
  await test('detects requests for a human', () => {
    assert.equal(detectHumanRequest('Can I speak to a real person please?'), true);
    assert.equal(detectHumanRequest('I want to talk with a receptionist'), true);
    assert.equal(detectHumanRequest('Do you offer teeth whitening?'), false);
  });

  console.log('Identity and tokens');
  await test('parses email and phone contacts', () => {
    assert.deepEqual(parseContact('Jane@Example.com'), { kind: 'email', value: 'jane@example.com' });
    assert.deepEqual(parseContact('+44 20 7946 0000'), { kind: 'phone', value: '+44 20 7946 0000' });
    assert.equal(parseContact('abc'), null);
  });
  await test('phone matching ignores formatting and country code', () => {
    assert.equal(phonesMatch('+44 20 7946 0000', '020 7946 0000'), true);
    assert.equal(phonesMatch('07700 900123', '07700 900124'), false);
  });
  await test('visitor tokens are hashed and verified', () => {
    const t = newVisitorToken();
    assert.ok(t.length >= 40);
    assert.equal(tokenMatches(t, hashToken(t)), true);
    assert.equal(tokenMatches('wrong-token-value-123456', hashToken(t)), false);
    assert.equal(tokenMatches(t, null), false);
  });
  await test('rate limiter blocks after the limit', () => {
    const key = `test-${Math.random()}`;
    for (let i = 0; i < 3; i++) assert.equal(rateLimit(key, 3, 60_000), true);
    assert.equal(rateLimit(key, 3, 60_000), false);
  });

  console.log('Opening hours and slots');
  await test('parses opening windows', () => {
    assert.deepEqual(parseWindow('09:00-17:00'), { open: 540, close: 1020 });
    assert.equal(parseWindow('17:00-09:00'), null);
    assert.equal(parseWindow(null), null);
  });
  await test('formats hours for the prompt', () => {
    const text = formatHours({ mon: '09:00-17:00', sun: null });
    assert.ok(text.includes('Mon 09:00–17:00'));
    assert.ok(text.includes('Sun closed'));
  });

  const clinic = { id: 'c1', timezone: 'Europe/London', opening_hours: { mon: '09:00-17:00', tue: '09:00-17:00', wed: '09:00-17:00', thu: '09:00-17:00', fri: '09:00-17:00', sat: '09:00-13:00', sun: null } as any };
  // Pick the next date that is open on a weekday, at least 3 days out so the lead-time rule never bites.
  let date = addDays(todayKey('Europe/London'), 3);
  while (!hoursForDate(date, clinic.opening_hours)) date = addDays(date, 1);

  await test('offers open slots and skips booked ones (overlap logic)', async () => {
    const busyStart = zonedDateToUtc(`${date}T10:00`, 'Europe/London').toISOString();
    const busyEnd = zonedDateToUtc(`${date}T10:30`, 'Europe/London').toISOString();
    const admin = fakeAdmin({ appointments: [{ id: 'a1', starts_at: busyStart, ends_at: busyEnd }] });
    const slots = await getAvailableSlots(admin, clinic, date, 30);
    assert.ok(slots.includes('09:00'), 'opening slot offered');
    assert.ok(slots.includes('09:30'), 'slot ending exactly at booking start is free');
    assert.ok(!slots.includes('10:00'), 'booked slot removed');
    assert.ok(slots.includes('10:30'), 'slot starting at booking end is free');
  });

  await test('a longer service removes slots that would run into a booking', async () => {
    const busyStart = zonedDateToUtc(`${date}T10:00`, 'Europe/London').toISOString();
    const busyEnd = zonedDateToUtc(`${date}T10:30`, 'Europe/London').toISOString();
    const admin = fakeAdmin({ appointments: [{ id: 'a1', starts_at: busyStart, ends_at: busyEnd }] });
    const slots = await getAvailableSlots(admin, clinic, date, 60);
    assert.ok(!slots.includes('09:30'), '60-minute visit at 09:30 would overlap 10:00');
    assert.ok(slots.includes('09:00'));
  });

  await test('closed days and past dates offer no slots', async () => {
    const admin = fakeAdmin({ appointments: [] });
    const sunday = (() => { let d = date; while (hoursForDate(d, clinic.opening_hours)) d = addDays(d, 1); return d; })();
    assert.deepEqual(await getAvailableSlots(admin, clinic, sunday, 30), []);
    assert.deepEqual(await getAvailableSlots(admin, clinic, addDays(todayKey('Europe/London'), -2), 30), []);
  });

  await test('slots at the end of the day stop at closing time', async () => {
    const admin = fakeAdmin({ appointments: [] });
    const slots = await getAvailableSlots(admin, clinic, date, 60);
    assert.ok(!slots.includes('16:30'), '60-minute visit at 16:30 would finish after 17:00');
    assert.ok(slots.includes('16:00'));
  });

  console.log('Conversation mapping');
  await test('maps patient, AI and staff turns for Claude', () => {
    const out = toClaudeMessages([
      { sender: 'ai', body: 'Welcome' },
      { sender: 'patient', body: 'Hi' },
      { sender: 'patient', body: 'Are you open?' },
      { sender: 'ai', body: 'Yes, Monday to Friday.' },
      { sender: 'staff', body: 'We can also do Saturdays.' },
      { sender: 'system', body: 'notice' },
      { sender: 'patient', body: 'Thanks' },
    ]);
    assert.equal(out[0].role, 'user', 'leading assistant welcome dropped');
    assert.equal(out[0].content, 'Hi\n\nAre you open?');
    assert.equal(out[1].role, 'assistant');
    // AI reply and the following staff message are consecutive assistant turns, so they merge.
    assert.equal(
      out[1].content,
      'Yes, Monday to Friday.\n\n[Clinic staff member] We can also do Saturdays.',
    );
    assert.equal(out[out.length - 1].role, 'user');
    assert.equal(out.length, 3);
  });

  console.log('API failure handling');
  await test('no ANTHROPIC_API_KEY produces a typed not_configured error, not a crash', async () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    const admin = fakeAdmin({ messages: [{ sender: 'patient', body: 'Hello' }], services: [], knowledge_base: [] });
    try {
      await generateReply({
        admin,
        clinic: { id: 'c1', name: 'Test Dental', timezone: 'Europe/London', address: null, phone: null, email: null, opening_hours: clinic.opening_hours },
        settings: null,
        conversationId: 'conv1',
        visitorName: null,
      });
      assert.fail('should have thrown');
    } catch (err) {
      assert.ok(err instanceof AiUnavailableError);
      assert.equal(err.reason, 'not_configured');
    } finally {
      if (saved) process.env.ANTHROPIC_API_KEY = saved;
    }
  });

  console.log(`\n${passed} tests passed${process.exitCode ? ' (with failures)' : ''}`);
}

main();
