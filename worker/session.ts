// The login session is a sealed cookie: AES-GCM over {login, token, exp},
// keyed from the SESSION_SECRET worker secret. Nothing is stored server-side,
// and the GitHub token never reaches the page's JavaScript.

export interface SessionData {
  login: string;
  /** the GitHub OAuth token, used only by the worker */
  token: string;
  /** seconds since epoch */
  exp: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

const b64url = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64url = (s: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function keyFrom(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(`deckowl-session:${secret}`));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(data: SessionData, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(secret), enc.encode(JSON.stringify(data)));
  return `${b64url(iv)}.${b64url(ct)}`;
}

/** The session, or null if the cookie is missing, forged, from another secret, or expired. */
export async function unseal(value: string | undefined, secret: string, now = Date.now() / 1000): Promise<SessionData | null> {
  if (!value) return null;
  const [iv, ct] = value.split('.');
  if (!iv || !ct) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64url(iv) }, await keyFrom(secret), unb64url(ct));
    const d = JSON.parse(dec.decode(pt)) as SessionData;
    if (typeof d.login !== 'string' || typeof d.token !== 'string' || !(d.exp > now)) return null;
    return d;
  } catch {
    return null;
  }
}

export function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export const cookie = (name: string, value: string, maxAge: number): string =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

export const randomToken = (bytes = 24): string => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

/** Constant-time string comparison for state tokens. */
export function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
