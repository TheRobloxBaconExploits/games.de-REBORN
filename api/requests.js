const crypto = require('crypto');
const { sendJson, handleOptions, readBody, isValidAdminCode, hasRedis, redisCmd } = require('./_lib');

const REQ_KEY = 'gamesde:requests:v1';

async function readRequests() {
  if (!hasRedis()) return [];
  const raw = await redisCmd('GET', REQ_KEY);
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeRequests(list) {
  await redisCmd('SET', REQ_KEY, JSON.stringify(list.slice(0, 300)));
}

module.exports = async (req, res) => {
  if (handleOptions(req, res)) return;
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });

  const body = await readBody(req);
  const action = String(body.action || '');

  if (!hasRedis()) {
    return sendJson(res, 503, { error: 'Requests storage requires UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in Vercel.' });
  }

  if (action === 'submit') {
    const name = String(body.name || '').trim().slice(0, 60);
    const url = String(body.url || '').trim().slice(0, 300);
    if (!name) return sendJson(res, 400, { error: 'Game name is required.' });

    const norm = name.toLowerCase();
    const existing = await readRequests();
    const dupes = existing.filter((it) => String(it.name || '').trim().toLowerCase() === norm);
    const filtered = existing.filter((it) => String(it.name || '').trim().toLowerCase() !== norm);

    const entry = {
      id: crypto.randomBytes(8).toString('hex'),
      name,
      url,
      created: Date.now()
    };
    filtered.unshift(entry);
    await writeRequests(filtered);
    return sendJson(res, 200, { ok: true, replacedDuplicates: dupes.length });
  }

  if (!isValidAdminCode(body.code)) {
    return sendJson(res, 403, { error: 'Invalid admin code.' });
  }

  if (action === 'list') {
    const list = await readRequests();
    return sendJson(res, 200, { ok: true, requests: list });
  }

  if (action === 'dismiss') {
    const id = String(body.id || '');
    const list = await readRequests();
    const next = list.filter((it) => it.id !== id);
    await writeRequests(next);
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 400, { error: 'Unknown action.' });
};
