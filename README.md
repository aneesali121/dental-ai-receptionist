# ReceptionAI

Text-only AI receptionist and admin dashboard for dental clinics. Built with Next.js (App Router), TypeScript, Tailwind, Supabase (Postgres, Auth, Realtime), and Recharts.

Phase 3 status: the Claude-powered receptionist is implemented end to end (knowledge base, services, live availability, booking, verification, rescheduling, cancellation, human handoff, safety checks and fallbacks). The embeddable website widget is the next phase.

## Local setup

1. Install dependencies: `npm install`
2. Create a Supabase project. In the SQL editor, run `supabase/migrations/0001_init.sql`, then `0002_app_support.sql`, then `0003_ai_engine.sql`.
3. Copy `.env.example` to `.env.local` and fill in:
   - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (Project Settings → API)
   - `NEXT_PUBLIC_APP_URL`, for example `http://localhost:3000`
   - `SUPABASE_SERVICE_ROLE_KEY` and `ANTHROPIC_API_KEY` are needed in later phases; leave them blank for now.
4. In Supabase Auth settings, leave email confirmation on or off as you prefer. If it is on, confirm your email before signing in.
5. Run `npm run dev` and open http://localhost:3000. Sign up, then create your clinic.

Without the Supabase variables the app runs in labeled demo mode: pages show empty states and no sample numbers.

## Adding staff

Team members must sign up themselves first. An owner then adds them by email under **Team Management** and chooses a role:
- **Owner**: everything, including AI configuration, knowledge base, settings, and team.
- **Receptionist**: chats, patients, and appointments.
- **Staff**: read chats and patients, reply, and add internal notes.

## Build and deploy

- `npm run typecheck` runs the TypeScript check.
- `npm run build` produces the production build.
- Deploy to Vercel by importing the repository. Set the same environment variables in Project Settings → Environment Variables. Never put the service role key or AI key in client code.

## Notes

- Appointment times are entered in the clinic timezone set under **Settings**. The database exclusion constraint prevents overlapping active appointments.
- The live inbox refreshes automatically when messages or conversations change (Supabase Realtime).
- Human replies take over a conversation and switch the AI off for it.

## AI receptionist (Phase 3)

### How it works

- Public chat endpoint: `POST /api/chat/message` with `{ clinicId, message, conversationId?, visitorToken?, visitorName? }`. The first call creates a conversation and returns a secret `visitorToken` once. The browser must send it with later messages. Only its SHA-256 hash is stored.
- Transcript restore: `GET /api/chat/history?clinicId&conversationId&visitorToken`.
- Each turn saves the visitor's message, runs safety checks, then calls Claude with the clinic's system prompt, Knowledge Base, services, opening hours and additional instructions from AI Configuration. Claude may call tools. The server runs each tool with the clinic and conversation taken from the session, never from model output. The reply is saved and returned.
- Tools: `list_services`, `get_availability`, `book_appointment`, `verify_patient`, `list_my_appointments`, `reschedule_appointment`, `cancel_appointment`, `request_human`.
- Booking is double-protected: the app recomputes free slots before inserting, and the database exclusion constraint on `appointments` rejects any overlap that gets through a race. Only a successful insert produces a booking reference.
- Identity for existing bookings: the visitor must give the booking reference and the email or phone used when booking. Five failed attempts lock verification for that conversation.
- Human handoff: asking for a person, or a tool-driven handoff, sets the conversation to human and stops AI replies. Staff hand it back with **Return to AI** in the inbox.
- Emergencies are caught before any model call. The patient gets urgent-care guidance and the conversation is flagged for staff with an internal note.
- Failures: a missing or invalid key, rate limit (429) or overload (529) produces a clear message to the visitor, flags the conversation as pending, and adds an internal note. Nothing is marked as booked.

### Environment variables (server-side)

| Variable | Used by | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | AI replies | Server-only. Never prefix with `NEXT_PUBLIC_`. |
| `SUPABASE_SERVICE_ROLE_KEY` | Public chat endpoint and AI tools | Server-only. Bypasses RLS, so every query is scoped by clinic ID. |

### Configuring Vercel

1. Open your project in Vercel → **Settings → Environment Variables**.
2. Add `ANTHROPIC_API_KEY` with your key from console.anthropic.com. Select Production, Preview, and Development as needed. Leave "Sensitive" enabled.
3. Add `SUPABASE_SERVICE_ROLE_KEY` from Supabase → Project Settings → API. Mark it Sensitive.
4. Redeploy (**Deployments → ⋯ → Redeploy**). Environment variables only apply to new builds and functions.
5. Check the logs (**Logs** tab) for `[ai]` or `[chat]` lines if replies fail.

### Testing the AI receptionist

Offline tests (no keys needed):

```bash
npm run test:ai     # 15 checks: safety detection, identity matching, slot/overlap logic, message mapping, API-failure handling
npm run typecheck
npm run build
```

Live tests (needs Supabase, migrations 0001–0003, and `ANTHROPIC_API_KEY`):

1. **Knowledge Base answer.** Add an entry such as "Parking: free for 2 hours behind the clinic". In AI Configuration → Test the AI receptionist, ask "Is there parking?". The reply should match the entry.
2. **Unknown facts.** Ask "Do you do dental implants?" when no entry exists. The AI should say it does not have that information and offer to pass it to the team. It must not invent an answer.
3. **Booking.** Ask "I'd like a cleaning next Tuesday morning". The AI should list services, then offer times from `get_availability`. Choose one and give a name and email. It should return a reference such as `APT-3F9A1C`. Confirm it appears under Appointments as confirmed.
4. **Unavailable slots.** Ask for a time you already booked. The AI should say it is not available and offer alternatives.
5. **Double-booking protection.** In the Supabase SQL editor, insert a second active appointment that overlaps an existing one:

   ```sql
   insert into appointments (clinic_id, patient_id, reference, starts_at, ends_at, status)
   select clinic_id, patient_id, 'TEST0001', starts_at + interval '10 minutes', ends_at + interval '10 minutes', 'confirmed'
   from appointments where status in ('pending','confirmed') limit 1;
   ```

   It should fail with an exclusion-constraint error (SQLSTATE 23P01).
6. **Cancel and reschedule.** In a new chat, give the reference and the email used to book. Only after verification should the AI show or change the booking. Ask for a wrong email and confirm the AI refuses.
7. **Human takeover.** Type "I want to speak to a real person". The conversation should show Pending and Human, with an internal note. Send a reply from the inbox, then confirm the AI stays silent. Click **Return to AI** and confirm replies resume.
8. **Emergency.** Type "severe tooth pain and my face is swollen". The reply should give urgent-care guidance and the inbox should show an URGENT note.
9. **API failure.** Set `ANTHROPIC_API_KEY` to an invalid value and redeploy or restart locally. The visitor should see a fallback message, and the conversation should be flagged as pending with an "AI reply failed" note.

### Limitations

- Rate limits are per server instance, so they are best-effort on serverless. Use Upstash or Redis for strict global limits.
- The widget is not built yet. Until Phase 4, visitors can only reach the AI through the dashboard test chat or by calling the public endpoint directly.
- Live Claude and Supabase behavior was not exercised in the build sandbox, which had no credentials. The offline suite and build pass; run the live checklist above before relying on it.
