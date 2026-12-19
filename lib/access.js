// Checks the Cloudflare Access token on each request, so the data endpoint
// answers only people who signed in through your Access policy.
// https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/

const b64urlToBytes = (s) => {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const b64urlToJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

let certCache = { url: null, keys: null, at: 0 };

async function getKeys(certsUrl, fetchImpl) {
  if (certCache.url === certsUrl && certCache.keys && Date.now() - certCache.at < 10 * 60 * 1000) return certCache.keys;
  const res = await fetchImpl(certsUrl);
  if (!res.ok) throw new Error(`Could not load Access certificates (${res.status})`);
  const body = await res.json();
  certCache = { url: certsUrl, keys: body.keys || [], at: Date.now() };
  return certCache.keys;
}

function cookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  const m = raw.split(/;\s*/).find((p) => p.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}

const allowList = (env) => String(env.ALLOWED_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);

/**
 * Worker-level Access (Worker > Access/Security tab > Protect this Worker):
 * Cloudflare has already checked the sign-in and hands us ctx.access.
 * We then only require the email to be on ALLOWED_EMAILS.
 */
async function fromWorkerAccess(access, env) {
  const allowed = allowList(env);
  if (!allowed.length) throw new Error('Set ALLOWED_EMAILS to your email address.');
  let identity = null;
  if (typeof access.getIdentity === 'function') identity = await access.getIdentity();
  const email = String((identity && identity.email) || '').toLowerCase();
  if (!email || !allowed.includes(email)) throw new Error('This account is not allowed.');
  return email;
}

/**
 * Returns the signed-in email, or throws if the sign-in is missing or invalid.
 * Uses Worker-level Access (ctx.access) when present, otherwise checks the
 * Cf-Access-Jwt-Assertion token against TEAM_DOMAIN and POLICY_AUD.
 * @param {Request} request
 * @param {{ACCESS_TEAM_DOMAIN: string, ACCESS_AUD: string, ALLOWED_EMAILS?: string}} env  ACCESS_AUD may list several tags, comma-separated
 */
export async function verifyAccess(request, env, fetchImpl = fetch, ctx = undefined) {
  if (ctx && ctx.access) return fromWorkerAccess(ctx.access, env);
  const team = String(env.TEAM_DOMAIN || env.ACCESS_TEAM_DOMAIN || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const auds = String(env.POLICY_AUD || env.ACCESS_AUD || '').split(',').map((a) => a.trim()).filter(Boolean);
  if (!team) {
    const hasHeader = !!(request.headers.get('Cf-Access-Jwt-Assertion') || cookie(request, 'CF_Authorization'));
    throw new Error(hasHeader
      ? 'Signed in, but the Worker can’t see a TEAM_DOMAIN setting. Settings it can see: ' + (['SHEET_API_URL', 'SHEET_API_TOKEN', 'TEAM_DOMAIN', 'ALLOWED_EMAILS', 'POLICY_AUD'].filter((k) => env[k]).join(', ') || 'none') + '. [code A1]'
      : 'No Cloudflare Access sign-in reached the Worker. [code A2]');
  }

  const token = request.headers.get('Cf-Access-Jwt-Assertion') || cookie(request, 'CF_Authorization');
  if (!token) throw new Error('Not signed in through Cloudflare Access.');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed Access token.');
  const header = b64urlToJson(parts[0]);
  const payload = b64urlToJson(parts[1]);
  if (header.alg !== 'RS256') throw new Error('Unexpected token algorithm.');

  const certsUrl = `https://${team}/cdn-cgi/access/certs`;
  let jwk = (await getKeys(certsUrl, fetchImpl)).find((k) => k.kid === header.kid);
  if (!jwk) { certCache.keys = null; jwk = (await getKeys(certsUrl, fetchImpl)).find((k) => k.kid === header.kid); } // keys rotated
  if (!jwk) throw new Error('Unknown signing key.');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new Error('Bad token signature.');

  const now = Math.floor(Date.now() / 1000);
  if (payload.iss !== `https://${team}`) throw new Error('Token from the wrong Access team.');
  // POLICY_AUD is optional: without it, any Access app in your own team is accepted
  // (the token must still be signed by your team and the email must be allowed).
  const tokenAuds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (auds.length && !tokenAuds.some((a) => auds.includes(a))) throw new Error('Token for a different Access application.');
  if (typeof payload.exp !== 'number' || payload.exp < now) throw new Error('Token expired.');
  if (typeof payload.nbf === 'number' && payload.nbf > now + 60) throw new Error('Token not valid yet.');

  const email = String(payload.email || '').toLowerCase();
  const allowed = allowList(env);
  if (!auds.length && !allowed.length) throw new Error('Set ALLOWED_EMAILS to your email address.');
  if (allowed.length && !allowed.includes(email)) throw new Error('This account is not allowed.');
  return email;
}
