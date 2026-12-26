'use strict';

const http = require('node:http');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 10000);
const DEMO_MODE = String(process.env.DEMO_MODE || '').toLowerCase() === 'true';
const JWT_SECRET = process.env.JWT_SECRET || '';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '*')
  .split(',').map((s) => s.trim()).filter(Boolean);
const TOKEN_TTL_SECONDS = 12 * 60 * 60;
const BODY_LIMIT = 16 * 1024;
const RATE_LIMIT = 120;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RESOLVE_RATE_LIMIT = 10;
const RESOLVE_RATE_WINDOW_MS = 15 * 60 * 1000;
const MYHAPPR_TIMEOUT_MS = 8000;
const MYHAPPR_URL = 'https://api.myhappr.com/api/v1/public/account/resolve';
const MYHAPPR_BANK_CODE = '090405';
const rateBuckets = new Map();
const resolveRateBuckets = new Map();

if (!DEMO_MODE) {
  console.error('Refusing to start: set DEMO_MODE=true. This starter is demo-only.');
  process.exit(1);
}
if (JWT_SECRET.length < 32) {
  console.error('Refusing to start: JWT_SECRET must contain at least 32 characters.');
  process.exit(1);
}

function send(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin || ALLOWED_ORIGINS.includes('*')) {
    return { 'Access-Control-Allow-Origin': '*' };
  }
  if (!ALLOWED_ORIGINS.includes(origin)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    'Vary': 'Origin',
  };
}

function applyRateLimit(req, res) {
  const now = Date.now();
  const key = req.socket.remoteAddress || 'unknown';
  let bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + RATE_WINDOW_MS };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > RATE_LIMIT) {
    send(res, 429, { ok: false, error: 'rate_limited', message: 'Please try again later.' }, {
      'Retry-After': String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))),
    });
    return false;
  }
  return true;
}

function applyResolveRateLimit(req, res) {
  const now = Date.now();
  const key = req.socket.remoteAddress || 'unknown';
  let bucket = resolveRateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + RESOLVE_RATE_WINDOW_MS };
    resolveRateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > RESOLVE_RATE_LIMIT) {
    send(res, 429, { ok: false, error: 'rate_limited', message: 'Please try again later.' }, {
      'Retry-After': String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))),
    });
    return false;
  }
  return true;
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw Object.assign(new Error('Request body too large.'), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 });
  }
}

function makeToken(userId) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({
    sub: userId,
    demo: true,
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function readToken(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+([^\s]+)$/i.exec(header);
  if (!match) return null;
  const parts = match[1].split('.');
  if (parts.length !== 2) return null;
  const [payload, suppliedSignature] = parts;
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(payload).digest();
  let supplied;
  try { supplied = Buffer.from(suppliedSignature, 'base64url'); } catch { return null; }
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (claims.demo !== true || typeof claims.sub !== 'string' || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

function validEmail(value) {
  return typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validPhone(value) {
  if (typeof value !== 'string' || value.length > 32) return false;
  const digits = value.replace(/[\s()+.-]/g, '');
  return /^\d{7,16}$/.test(digits);
}

function validResolveAccountNumber(value) {
  return typeof value === 'string' && /^(?:805\d{7}|(?:90|81|91|70|71)\d{8})$/.test(value);
}

function accountNameFromResponse(payload) {
  const candidates = [payload?.accountName, payload?.data?.accountName, payload?.result?.accountName];
  return candidates.find((value) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 120)?.trim() || null;
}

const server = http.createServer(async (req, res) => {
  const cors = corsHeaders(req);
  if (!cors) return send(res, 403, { ok: false, error: 'origin_not_allowed' });
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      ...cors,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '600',
    });
    return res.end();
  }
  if (!applyRateLimit(req, res)) return;

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      return send(res, 200, { ok: true, service: 'demo-api', mode: 'demo' }, cors);
    }

    if (req.method === 'POST' && url.pathname === '/api/account/resolve-name') {
      if (!applyResolveRateLimit(req, res)) return;
      const body = await readJson(req);
      if (!body || typeof body !== 'object' || Array.isArray(body) || !validResolveAccountNumber(body.accountNumber)) {
        return send(res, 400, { ok: false, error: 'invalid_request', message: 'Enter a valid 10-digit account number.' }, cors);
      }
      const apiKey = process.env.MYHAPPR_API_KEY;
      if (!apiKey) {
        return send(res, 503, { ok: false, error: 'service_unavailable', message: 'Account name lookup is temporarily unavailable.' }, cors);
      }

      let upstream;
      try {
        upstream = await fetch(MYHAPPR_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
          body: JSON.stringify({ accountNumber: body.accountNumber, bankCode: MYHAPPR_BANK_CODE }),
          signal: AbortSignal.timeout(MYHAPPR_TIMEOUT_MS),
          redirect: 'error',
        });
        if (!upstream.ok) {
          return send(res, 502, { ok: false, error: 'lookup_failed', message: 'Account name lookup failed.' }, cors);
        }
        const payload = await upstream.json();
        const accountName = accountNameFromResponse(payload);
        if (!accountName) {
          return send(res, 502, { ok: false, error: 'lookup_failed', message: 'Account name lookup failed.' }, cors);
        }
        return send(res, 200, { ok: true, accountName }, cors);
      } catch {
        return send(res, 502, { ok: false, error: 'lookup_failed', message: 'Account name lookup failed.' }, cors);
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/demo/session') {
      const body = await readJson(req);
      if (Object.prototype.hasOwnProperty.call(body, 'pin') || Object.prototype.hasOwnProperty.call(body, 'password')) {
        return send(res, 400, {
          ok: false,
          error: 'pin_must_stay_local',
          message: 'Do not send a PIN or password. In this demo, create the PIN on-device only.',
        }, cors);
      }
      if (!validPhone(body.phone) || !validEmail(body.email)) {
        return send(res, 400, {
          ok: false,
          error: 'invalid_contact_format',
          message: 'Enter a phone number and email in a valid format. They are not verified or stored.',
        }, cors);
      }
      // Contact details are validated in memory only and are intentionally not logged or persisted.
      const userId = crypto.randomUUID();
      return send(res, 201, {
        ok: true,
        demo: true,
        accessToken: makeToken(userId),
        tokenType: 'Bearer',
        expiresInSeconds: TOKEN_TTL_SECONDS,
        nextStep: 'Create a demo PIN on-device; do not send it to this API.',
      }, cors);
    }

    if (req.method === 'GET' && url.pathname === '/api/demo/home') {
      const claims = readToken(req);
      if (!claims) return send(res, 401, { ok: false, error: 'invalid_or_expired_demo_session' }, cors);
      return send(res, 200, {
        ok: true,
        demo: true,
        profile: { id: claims.sub, verification: 'not_performed' },
        account: { balance: 0, currency: 'NGN' },
        transactions: [],
      }, cors);
    }

    return send(res, 404, { ok: false, error: 'not_found' }, cors);
  } catch (error) {
    return send(res, error.status || 500, {
      ok: false,
      error: error.status ? 'invalid_request' : 'internal_error',
      message: error.status ? error.message : 'Unexpected server error.',
    }, cors);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Demo API listening on port ${PORT}; demo mode only.`);
});

// Bound memory usage for the simple in-memory demo rate limiter.
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets) if (bucket.resetAt <= now) rateBuckets.delete(key);
  for (const [key, bucket] of resolveRateBuckets) if (bucket.resetAt <= now) resolveRateBuckets.delete(key);
}, RATE_WINDOW_MS).unref();
