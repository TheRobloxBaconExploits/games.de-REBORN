const crypto = require('crypto');

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const IP_SALT = process.env.IP_SALT || 'gamesde-reborn';

const KEY = 'gde:requests';
const MAX_REQUESTS = 500;
const BAD = /\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|cunt\w*|nigg\w+|fag(?:got)?s?|retard\w*)\b/gi;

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
const mask = (s) => String(s).replace(BAD, (m) => '*'.repeat(m.length));

function getIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.headers['x-real-ip'] || (req.socket && req.socket.remoteAddress) || 'unknown';
}

async function underLimit(key, limit, windowSec) {
  const n = (await redis([['INCR', key]]))[0];
  if (n === 1) await redis([['EXPIRE', key, windowSec]]);
  return n <= limit;
}

function codeOk(code) {
  code = String(code || '');
  if (!code) return false;
  const given = crypto.createHash('sha256').update(code).digest();
  return [process.env.ADMIN_CODE, process.env.EDITOR_CODE].some(function (valid) {
    if (!valid) return false;
    return crypto.timingSafeEqual(given, crypto.createHash('sha256').update(valid).digest());
  });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const send = (status, obj) => res.status(status).json(obj);

  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405, { error: 'POST only' }); }
  if (!REDIS_URL || !REDIS_TOKEN) return send(503, { error: 'Requests are not set up yet.' });

  let b;
  try { b = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); } catch (e) { return send(400, { error: 'bad request' }); }
  const ip = sha256(IP_SALT + '|' + getIp(req)).slice(0, 24);

  try {
    if (b.action === 'submit') {
      const name = mask(String(b.name || '').trim().slice(0, 60));
      let url = String(b.url || '').trim().slice(0, 300);
      if (!name) return send(400, { error: 'Please enter a game name.' });
      if (url && !/^https?:\/\//i.test(url)) url = '';
      if (!(await underLimit('gde:rl:request:' + ip, 100, 3600))) return send(429, { error: 'You have sent a lot of requests. Try again later.' });
      if ((await redis([['HLEN', KEY]]))[0] >= MAX_REQUESTS) return send(503, { error: 'The request inbox is full right now.' });
      const created = Date.now();
      const id = created.toString(36) + crypto.randomBytes(3).toString('hex');
      const normName = name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const normUrl = url.toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
      const flat = (await redis([['HGETALL', KEY]]))[0] || [];
      const dupIds = [];
      for (let i = 0; i < flat.length; i += 2) {
        try {
          const item = JSON.parse(flat[i + 1]);
          const itemName = String(item.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          const itemUrl = String(item.url || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
          if ((normName && itemName === normName) || (normUrl && itemUrl && itemUrl === normUrl)) {
            dupIds.push(flat[i]);
          }
        } catch (e) { /* skip bad entry */ }
      }
      const cmds = [];
      if (dupIds.length) cmds.push(['HDEL', KEY].concat(dupIds));
      cmds.push(['HSET', KEY, id, JSON.stringify({ id, name, url, created })]);
      await redis(cmds);
      return send(200, { ok: true, replacedDuplicates: dupIds.length });
    }

    if (b.action === 'list' || b.action === 'dismiss') {
      const failKey = 'gde:rl:adminfail:' + ip;
      const fails = Number((await redis([['GET', failKey]]))[0] || 0);
      if (fails >= 10) return send(429, { error: 'Too many wrong codes. Try again in 15 minutes.' });
      if (!codeOk(b.code)) {
        await underLimit(failKey, 1000, 900);
        return send(401, { error: 'unauthorized' });
      }

      if (b.action === 'dismiss') {
        await redis([['HDEL', KEY, String(b.id || '').slice(0, 40)]]);
        return send(200, { ok: true });
      }
      const flat = (await redis([['HGETALL', KEY]]))[0] || [];
      const list = [];
      for (let i = 1; i < flat.length; i += 2) {
        try { list.push(JSON.parse(flat[i])); } catch (e) { /* skip bad entry */ }
      }
      list.sort(function (a, c) { return c.created - a.created; });
      return send(200, { requests: list.slice(0, 200) });
    }

    return send(400, { error: 'Unknown action' });
  } catch (e) {
    return send(500, { error: 'Server error. Try again in a moment.' });
  }
};
```[cite: 5]