/**
 * KampDJ skylagring – Cloudflare Worker foran en privat R2-bøtte.
 *
 * Lesing (telefoner):
 *   POST /session              {"code": "<klubbkode>"}  → {"token", "exp"}
 *   GET|HEAD /t/<plexKey>?s=<token>                     → lydfilen (støtter Range)
 *
 * Skriving (bare admin, med opplastingsnøkkel i Authorization: Bearer …):
 *   GET    /admin/list                                  → {"keys": ["123", …]}
 *   PUT    /admin/t/<plexKey>   (lydfil i body)
 *   DELETE /admin/t/<plexKey>
 *
 * Hemmeligheter (settes med `npx wrangler secret put <NAVN>`):
 *   CLUB_CODE   – klubbkoden foreldre/funksjonærer taster inn
 *   UPLOAD_KEY  – opplastingsnøkkel, bare for admin
 *   SIGNING_KEY – lang tilfeldig streng som signerer øktene (bytt den for å logge ut alle)
 */

const KEY_RE = /^\d{1,12}$/;
const TOKEN_TTL_SEC = 24 * 60 * 60;
const MAX_UPLOAD_BYTES = 95 * 1024 * 1024; // Cloudflare tillater maks 100 MB per forespørsel
const enc = new TextEncoder();

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Strict-Transport-Security': 'max-age=31536000'
};

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (e) {
      return json(500, { error: 'serverfeil' }, {});
    }
  }
};

async function handle(request, env) {
  // Klubbkoden kan være kort (f.eks. 4-sifret PIN i testfasen). Nøklene må være lange.
  const MIN_LEN = { CLUB_CODE: 4, UPLOAD_KEY: 12, SIGNING_KEY: 12 };
  for (const name of Object.keys(MIN_LEN)) {
    if (!env[name] || String(env[name]).trim().length < MIN_LEN[name]) return json(500, { error: `${name} mangler eller er for kort (minst ${MIN_LEN[name]} tegn)` }, {});
  }
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const originOk = !!origin && allowed.includes(origin);
  const cors = originOk
    ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges, ETag' }
    : { 'Vary': 'Origin' };

  // Nettlesere som sender Origin må komme fra kampdj.no. (<audio> uten CORS sender ingen Origin; der er det tokenet som beskytter.)
  if (origin && !originOk) return json(403, { error: 'ukjent opprinnelse' }, cors);

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: { ...SECURITY_HEADERS, ...cors, 'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range', 'Access-Control-Max-Age': '86400' }
    });
  }

  const path = url.pathname;

  if (path === '/session' && request.method === 'POST') {
    if (env.LOGIN_LIMITER) {
      const ip = request.headers.get('CF-Connecting-IP') || 'ukjent';
      const { success } = await env.LOGIN_LIMITER.limit({ key: ip });
      if (!success) return json(429, { error: 'for mange forsøk – vent litt' }, cors);
    }
    let body = null;
    try { body = await request.json(); } catch { /* ugyldig */ }
    const code = body && typeof body.code === 'string' ? body.code.trim().toLowerCase() : '';
    if (!code || code.length > 200 || !(await sameSecret(code, String(env.CLUB_CODE).trim().toLowerCase()))) {
      await new Promise((r) => setTimeout(r, 600)); // gjør gjetting tregere
      return json(401, { error: 'feil klubbkode' }, cors);
    }
    const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC;
    return json(200, { token: await signToken(env.SIGNING_KEY, exp), exp }, cors);
  }

  const read = path.match(/^\/t\/(\d{1,12})$/);
  if (read && (request.method === 'GET' || request.method === 'HEAD')) {
    if (!(await verifyToken(env.SIGNING_KEY, url.searchParams.get('s') || ''))) return json(401, { error: 'ugyldig eller utløpt økt' }, cors);
    return serveObject(request, env, 't/' + read[1], cors);
  }

  if (path.startsWith('/admin/')) {
    const auth = request.headers.get('Authorization') || '';
    const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!given || !(await sameSecret(given, String(env.UPLOAD_KEY).trim()))) {
      await new Promise((r) => setTimeout(r, 600));
      return json(401, { error: 'feil opplastingsnøkkel' }, cors);
    }
    if (path === '/admin/list' && request.method === 'GET') {
      const keys = [];
      let cursor;
      do {
        const page = await env.BUCKET.list({ prefix: 't/', cursor, limit: 1000 });
        for (const o of page.objects) keys.push({ key: o.key.slice(2), size: o.size });
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return json(200, { keys }, cors);
    }
    const m = path.match(/^\/admin\/t\/([^/]+)$/);
    if (m) {
      if (!KEY_RE.test(m[1])) return json(400, { error: 'ugyldig nøkkel' }, cors);
      const key = 't/' + m[1];
      if (request.method === 'DELETE') {
        await env.BUCKET.delete(key);
        return json(200, { ok: true }, cors);
      }
      if (request.method === 'PUT') {
        const type = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        if (!/^audio\/[a-z0-9.+-]{1,40}$/.test(type)) return json(415, { error: 'bare lydfiler (audio/*)' }, cors);
        const len = Number(request.headers.get('Content-Length'));
        if (!Number.isFinite(len) || len <= 0) return json(411, { error: 'Content-Length mangler' }, cors);
        if (len > MAX_UPLOAD_BYTES) return json(413, { error: 'filen er for stor' }, cors);
        const obj = await env.BUCKET.put(key, request.body, { httpMetadata: { contentType: type } });
        return json(200, { ok: true, size: obj.size }, cors);
      }
    }
  }

  return json(404, { error: 'finnes ikke' }, cors);
}

async function serveObject(request, env, key, cors) {
  const obj = request.method === 'HEAD'
    ? await env.BUCKET.head(key)
    : await env.BUCKET.get(key, { range: request.headers, onlyIf: request.headers });
  if (!obj) return json(404, { error: 'sangen er ikke lastet opp' }, cors);
  const h = new Headers({ ...SECURITY_HEADERS, ...cors });
  obj.writeHttpMetadata(h);
  const type = (h.get('Content-Type') || '').toLowerCase();
  if (!type.startsWith('audio/')) h.set('Content-Type', 'application/octet-stream');
  h.set('ETag', obj.httpEtag);
  h.set('Accept-Ranges', 'bytes');
  h.set('Cache-Control', 'private, max-age=86400');
  if (request.method === 'HEAD') { h.set('Content-Length', String(obj.size)); return new Response(null, { status: 200, headers: h }); }
  if (!('body' in obj) || !obj.body) return new Response(null, { status: 304, headers: h }); // onlyIf slo til
  let status = 200;
  if (obj.range && request.headers.has('Range')) {
    const size = obj.size;
    let start, end;
    const r = obj.range;
    if (typeof r.suffix === 'number') { start = Math.max(0, size - r.suffix); end = size - 1; }
    else { start = Number(r.offset) || 0; end = typeof r.length === 'number' ? Math.min(size - 1, start + r.length - 1) : size - 1; }
    h.set('Content-Range', `bytes ${start}-${end}/${size}`);
    h.set('Content-Length', String(end - start + 1));
    status = 206;
  } else {
    h.set('Content-Length', String(obj.size));
  }
  return new Response(obj.body, { status, headers: h });
}

function json(status, data, cors) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...SECURITY_HEADERS, ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

/** Sammenligner to hemmeligheter uten å lekke timing (sammenligner SHA-256 av begge). */
async function sameSecret(a, b) {
  const [ha, hb] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function unb64url(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function signToken(secret, exp) {
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode('kampdj-v1.' + exp));
  return exp + '.' + b64url(sig);
}
async function verifyToken(secret, token) {
  const m = /^(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return false;
  const exp = Number(m[1]), now = Math.floor(Date.now() / 1000);
  if (exp < now || exp > now + TOKEN_TTL_SEC + 60) return false;
  try {
    return await crypto.subtle.verify('HMAC', await hmacKey(secret), unb64url(m[2]), enc.encode('kampdj-v1.' + exp));
  } catch { return false; }
}
