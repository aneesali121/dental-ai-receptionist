/**
 * Deterministic safety checks that run before any model call.
 * They are intentionally conservative: a false positive sends the patient to a human, which is the safe failure.
 */

const EMERGENCY_PATTERNS: RegExp[] = [
  /\b(severe|unbearable|excruciating|intense)\s+(tooth\s+|dental\s+)?pain\b/i,
  /\b(bleeding|bleed)\b.*\b(won'?t|will not|doesn'?t|does not|not)\s+stop\b/i,
  /\b(heavy|uncontrolled|lots of)\s+bleeding\b/i,
  /\b(face|cheek|jaw|neck)\s+(is\s+)?(very\s+)?swollen\b/i,
  /\bswelling\s+(in|of)\s+(my\s+|the\s+)?(face|jaw|neck|throat|eye)\b/i,
  /\b(can'?t|cannot|can not)\s+(breathe|swallow|open my mouth)\b/i,
  /\b(trouble|difficulty)\s+(breathing|swallowing)\b/i,
  /\b(knocked|knocked out|knocked loose)\b/i,
  /\bbroken\s+(jaw|tooth|teeth)\b/i,
  /\b(facial|mouth|dental)\s+injur(y|ies)\b/i,
  /\bemergency\b/i,
];

const HUMAN_PATTERNS: RegExp[] = [
  /\b(speak|talk|chat)\s+(to|with)\s+(a\s+|an\s+|some\s+|the\s+)?(human|real person|person|people|staff|receptionist|agent|someone|team member|operator)\b/i,
  /\b(real|live)\s+(human|person|agent)\b/i,
  /\b(human|agent|operator)\s+(please|help)\b/i,
];

export function detectEmergency(text: string): boolean {
  return EMERGENCY_PATTERNS.some((p) => p.test(text));
}

export function detectHumanRequest(text: string): boolean {
  return HUMAN_PATTERNS.some((p) => p.test(text));
}

export const EMERGENCY_REPLY =
  "This sounds urgent, and I can't assess it over chat. Please contact your local emergency number now, or go straight to the nearest emergency department or urgent dental service. I've also flagged this conversation for our team to contact you as soon as possible.";

export const HUMAN_HANDOFF_REPLY =
  "Of course. I've passed this conversation to our team, and a member of staff will reply here. Please keep this window open.";
