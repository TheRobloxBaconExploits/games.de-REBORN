// Vercel serverless function: accounts (register / login / sessions / saved profile).
// Data lives in Upstash Redis (Vercel Marketplace) and is reached through its REST API,
// so there are no npm dependencies.
//
// The browser never sends the real password. It derives a key from it (PBKDF2) and sends
// that; this function stores only a scrypt hash of the key with a random salt.
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const IP_SALT = process.env.IP_SALT || 'gamesde-reborn';

const USER_RE = /^[a-z0-9_]{3,20}$/;
const KEY_RE = /^[0-9a-f]{64}$/;
const SESSION_SECONDS = 30 * 24 * 3600;
const BAD = /(fuck|shit|bitch|asshole|cunt|nigg|fag|retard)/i;

async function redis(commands) {
  const r = await fetch(REDIS_URL.replace(/\/$/, '') + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + REDIS_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands)
  });
  if (!r.ok) throw new Error('redis ' + r.status);
  const out = await r.json();
  out.forEach(function (o) { if (o.error) throw new Error(o.error); });
  return out.map(function (o) { return o.result; });
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const userKey = (u) => 'gde:user:' + u;
const sessKey = (token) => 'gde:sess:' + sha256(token);

function getIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.headers['x-real-ip'] || (req.socket && req.socket.remoteAddress) || 'unknown';
}

// Returns true while under the limit (max `limit` calls per `windowSec`).
async function underLimit(key, limit, windowSec) {
  const n = (await redis([['INCR', key]]))[0];
  if (n === 1) await redis([['EXPIRE', key, windowSec]]);
  return n <= limit;
}

// Only keep known shapes, with size limits, so nobody can store junk.
function cleanProfile(raw) {
  let d;
  try { d = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
  if (!d || typeof d !== 'object') return null;
  const out = {};
  if (d.s && typeof d.s === 'object') {
    out.s = {};
    Object.keys(d.s).slice(0, 30).forEach(function (k) {
      const v = d.s[k], t = typeof v;
      if (t === 'boolean' || t === 'number') out.s[String(k).slice(0, 30)] = v;
      else if (t === 'string') out.s[String(k).slice(0, 30)] = v.slice(0, 500);
    });
  }
  const strs = (a, max) => Array.isArray(a)
    ? a.filter((x) => typeof x === 'string').slice(0, max).map((x) => x.slice(0, 64)) : null;
  const f = strs(d.f, 200); if (f) out.f = f;
  const r = strs(d.r, 14); if (r) out.r = r;
  if (d.p && typeof d.p === 'object') {
    out.p = {};
    Object.keys(d.p).slice(0, 300).forEach(function (k) {
      const n = Number(d.p[k]);
      if (isFinite(n) && n > 0) out.p[String(k).slice(0, 64)] = Math.min(Math.floor(n), 1000000);
    });
  }
  const str = JSON.stringify(out);
  return str.length > 40000 ? null : str;
}

function parseProfile(cell) {
  try { return cell ? JSON.parse(cell) : null; } catch (e) { return null; }
}

async function newSession(username) {
  const token = crypto.randomBytes(32).toString('hex');
  await redis([['SET', sessKey(token), username, 'EX', SESSION_SECONDS]]);
  return token;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const send = (status, obj) => res.status(status).json(obj);

  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405, { error: 'POST only' }); }
  if (!REDIS_URL || !REDIS_TOKEN) return send(503, { error: 'Accounts are not set up yet.' });

  let b;
  try { b = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); } catch (e) { return send(400, { error: 'bad request' }); }
  const ip = sha256(IP_SALT + '|' + getIp(req)).slice(0, 24);

  try {
    if (b.action === 'register') {
      const u = String(b.username || '').trim().toLowerCase();
      const key = String(b.key || '');
      if (!USER_RE.test(u)) return send(400, { error: 'Username must be 3-20 letters, numbers or underscores.' });
      if (BAD.test(u)) return send(400, { error: 'Please choose a different username.' });
      if (!KEY_RE.test(key)) return send(400, { error: 'bad request' });
      if (!(await underLimit('gde:rl:reg:' + ip, 100, 3600))) return send(429, { error: 'Too many sign-ups from this network. Try again later.' });

      const salt = crypto.randomBytes(16).toString('hex');
      const hash = (await scrypt(key, salt, 32)).toString('hex');
      const created = (await redis([['HSETNX', userKey(u), 'salt', salt]]))[0];
      if (!created) return send(409, { error: 'That username is taken.' });
      const prof = b.profile ? cleanProfile(b.profile) : null;
      await redis([['HSET', userKey(u), 'hash', hash, 'created', String(Date.now()), 'profile', prof || '']]);
      return send(200, { ok: true, username: u, token: await newSession(u), profile: null });
    }

    if (b.action === 'login') {
      const u = String(b.username || '').trim().toLowerCase();
      const key = String(b.key || '');
      const fail = () => send(401, { error: 'Wrong username or password.' });
      if (!USER_RE.test(u) || !KEY_RE.test(key)) return fail();
      if (!(await underLimit('gde:rl:loginip:' + ip, 40, 600))) return send(429, { error: 'Too many attempts. Wait a few minutes and try again.' });
      if (!(await underLimit('gde:rl:login:' + u, 6, 600))) return send(429, { error: 'Too many attempts on this account. Wait 10 minutes and try again.' });

      const [salt, hash, profile] = (await redis([['HMGET', userKey(u), 'salt', 'hash', 'profile']]))[0] || [];
      if (!salt || !hash) return fail();
      const calc = await scrypt(key, salt, 32);
      const stored = Buffer.from(hash, 'hex');
      if (stored.length !== calc.length || !crypto.timingSafeEqual(stored, calc)) return fail();

      await redis([['DEL', 'gde:rl:login:' + u]]);
      return send(200, { ok: true, username: u, token: await newSession(u), profile: parseProfile(profile) });
    }

    if (b.action === 'logout') {
      if (b.token) await redis([['DEL', sessKey(String(b.token))]]);
      return send(200, { ok: true });
    }

    if (b.action === 'loadProfile' || b.action === 'saveProfile') {
      const token = String(b.token || '');
      const who = token.length >= 32 ? (await redis([['GET', sessKey(token)]]))[0] : null;
      if (!who) return send(401, { error: 'Your session expired. Please log in again.', expired: true });
      if (b.action === 'loadProfile') {
        const cell = (await redis([['HGET', userKey(who), 'profile']]))[0];
        return send(200, { ok: true, profile: parseProfile(cell) });
      }
      const clean = cleanProfile(b.profile);
      if (!clean) return send(400, { error: 'bad profile' });
      await redis([['HSET', userKey(who), 'profile', clean]]);
      return send(200, { ok: true });
    }

    return send(400, { error: 'Unknown action' });
  } catch (e) {
    return send(500, { error: 'Server error. Try again in a moment.' });
  }
};
```[cite: 6]

### `api/requests.js` (100/hr + deletes duplicate requests)
```javascript
// Vercel serverless function: game requests.
// Visitors submit requests; the admin and editor panels list and dismiss them.
// Uses the same Upstash Redis database as api/account.js (no extra setup).
//
// Needs the ADMIN_CODE and EDITOR_CODE environment variables you already added in Vercel
// (the panels send the code you typed at unlock, and it is checked here).
const crypto = require('crypto');

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const IP_SALT = process.env.IP_SALT || 'gamesde-reborn';

const KEY = 'gde:requests';
const MAX_REQUESTS = 500;
const BAD = /\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|cunt\w*|nigg\w+|fag(?:got)?s?|retard\w*)\b/gi;

async function redis(commands) {