import { createHash, randomBytes, timingSafeEqual } from 'crypto';

/** Opaque token the visitor keeps in their browser. Only its SHA-256 hash is stored. */
export function newVisitorToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function tokenMatches(token: string, storedHash: string | null): boolean {
  if (!storedHash) return false;
  const a = Buffer.from(hashToken(token));
  const b = Buffer.from(storedHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function phoneDigits(value: string): string {
  return value.replace(/\D/g, '');
}

/** Two phone numbers match when their last 9 digits agree (ignores country-code and spacing differences). */
export function phonesMatch(a: string, b: string): boolean {
  const x = phoneDigits(a);
  const y = phoneDigits(b);
  if (x.length < 7 || y.length < 7) return false;
  return x.slice(-9) === y.slice(-9);
}

export type Contact = { kind: 'email' | 'phone'; value: string };

export function parseContact(raw: string): Contact | null {
  const v = raw.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { kind: 'email', value: v.toLowerCase() };
  if (phoneDigits(v).length >= 7 && /^[+\d\s().-]+$/.test(v)) return { kind: 'phone', value: v };
  return null;
}

/** Simple in-memory limiter. Best-effort per server instance; add Redis/Upstash for strict global limits. */
const hits = new Map<string, number[]>();
export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 10_000) hits.clear();
  return true;
}
