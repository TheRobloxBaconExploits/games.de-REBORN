const crypto = require('crypto');
const { sendJson, handleOptions, readBody, isValidAdminCode, hasRedis, redisCmd, LINK_RE } = require('./_lib');

const CHAT_KEY = 'gamesde:chat:v1';
const MAX_MSGS = 120;

function fallbackSheetUrl() {
  return (process.env.CHAT_SHEET_URL || process.env.SHEET_URL || '').trim();
}

async function loadMessages() {
  if (hasRedis()) {
    const raw = await redisCmd('LRANGE', CHAT_KEY, 0, MAX_MSGS - 1);
    if (!Array.isArray(raw)) return [];
    return raw.map((item) => {
      try { return typeof item === 'string' ? JSON.parse(item) : item; } catch { return null; }
    }).filter(Boolean).reverse();
  }
  const sheet = fallbackSheetUrl();
  if (!sheet) return [];
  const res = await fetch(sheet, { cache: 'no-store' });
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

module.exports = async (req, res) => {
  if (handleOptions(req, res)) return;

  if (req.method === 'GET') {
    try {
      const messages = await loadMessages();
      return sendJson(res, 200, messages);
    } catch (err) {
      return sendJson(res, 500, { error: 'Failed to load chat messages' });
    }
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  const body = await readBody(req);
  const action = String(body.action || 'chat');

  if (action === 'deleteMessage') {
    if (!isValidAdminCode(body.code)) {
      return sendJson(res, 403, { error: 'Invalid admin code' });
    }
    if (!hasRedis()) {
      return sendJson(res, 501, { error: 'Chat moderation requires Upstash Redis env vars on Vercel' });
    }
    const id = String(body.id || '');
    const list = await redisCmd('LRANGE', CHAT_KEY, 0, MAX_MSGS - 1);
    const kept = (Array.isArray(list) ? list : []).filter((raw) => {
      try {
        const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return obj && obj.id !== id;
      } catch {
        return true;
      }
    });
    await redisCmd('DEL', CHAT_KEY);
    for (let i = kept.length - 1; i >= 0; i--) {
      await redisCmd('RPUSH', CHAT_KEY, typeof kept[i] === 'string' ? kept[i] : JSON.stringify(kept[i]));
    }
    return sendJson(res, 200, { ok: true });
  }

  const user = String(body.user || 'Anonymous').trim().slice(0, 25) || 'Anonymous';
  const message = String(body.message || '').trim().slice(0, 250);
  if (!message) return sendJson(res, 400, { error: 'Message cannot be empty' });
  if (LINK_RE.test(message)) return sendJson(res, 400, { error: "Links aren't allowed in chat." });

  const entry = {
    id: crypto.randomBytes(8).toString('hex'),
    user,
    message,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };

  if (hasRedis()) {
    await redisCmd('LPUSH', CHAT_KEY, JSON.stringify(entry));
    await redisCmd('LTRIM', CHAT_KEY, 0, MAX_MSGS - 1);
    return sendJson(res, 200, { ok: true, message: entry });
  }

  const sheet = fallbackSheetUrl();
  if (!sheet) {
    return sendJson(res, 503, { error: 'Configure UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN (or CHAT_SHEET_URL) in Vercel.' });
  }
  const r = await fetch(sheet, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'chat', user, message })
  });
  const text = await r.text();
  try {
    return sendJson(res, 200, JSON.parse(text));
  } catch {
    return sendJson(res, 200, { ok: true });
  }
};
