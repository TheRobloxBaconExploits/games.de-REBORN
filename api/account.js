const { sendJson, handleOptions, readBody, hasRedis, redisCmd, makeToken, hashPasswordKey } = require('./_lib');

const USER_RE = /^[a-z0-9_]{3,20}$/;
const SESSION_TTL_SEC = 60 * 60 * 24 * 30; // 30 days

async function getUser(username) {
  const raw = await redisCmd('GET', `gamesde:user:${username}`);
  if (!raw) return null;
  try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; }
}

async function getSession(token) {
  if (!token || typeof token !== 'string') return null;
  const raw = await redisCmd('GET', `gamesde:sess:${token}`);
  if (!raw) return null;
  try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; }
}

function parseProfile(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

module.exports = async (req, res) => {
  if (handleOptions(req, res)) return;
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });

  if (!hasRedis()) {
    return sendJson(res, 503, { error: 'Accounts require UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in Vercel.' });
  }

  const body = await readBody(req);
  const action = String(body.action || '');

  if (action === 'register') {
    const username = String(body.username || '').trim().toLowerCase();
    const key = String(body.key || '');
    if (!USER_RE.test(username) || key.length < 16) {
      return sendJson(res, 400, { error: 'Invalid username or password key.' });
    }
    const existing = await getUser(username);
    if (existing) return sendJson(res, 409, { error: 'That username is already taken.' });

    const profileObj = parseProfile(body.profile) || {};
    const record = {
      username,
      keyHash: hashPasswordKey(username, key),
      profile: profileObj,
      createdAt: Date.now()
    };
    await redisCmd('SET', `gamesde:user:${username}`, JSON.stringify(record));

    const token = makeToken();
    await redisCmd('SET', `gamesde:sess:${token}`, JSON.stringify({ username }), 'EX', SESSION_TTL_SEC);
    return sendJson(res, 200, { ok: true, username, token, profile: profileObj });
  }

  if (action === 'login') {
    const username = String(body.username || '').trim().toLowerCase();
    const key = String(body.key || '');
    const record = await getUser(username);
    if (!record || record.keyHash !== hashPasswordKey(username, key)) {
      return sendJson(res, 401, { error: 'Invalid username or password.' });
    }
    const token = makeToken();
    await redisCmd('SET', `gamesde:sess:${token}`, JSON.stringify({ username }), 'EX', SESSION_TTL_SEC);
    return sendJson(res, 200, { ok: true, username, token, profile: record.profile || null });
  }

  if (action === 'loadProfile') {
    const sess = await getSession(body.token);
    if (!sess) return sendJson(res, 401, { error: 'Session expired', expired: true });
    const record = await getUser(sess.username);
    if (!record) return sendJson(res, 404, { error: 'Account not found' });
    return sendJson(res, 200, { ok: true, username: record.username, profile: record.profile || null });
  }

  if (action === 'saveProfile') {
    const sess = await getSession(body.token);
    if (!sess) return sendJson(res, 401, { error: 'Session expired', expired: true });
    const record = await getUser(sess.username);
    if (!record) return sendJson(res, 404, { error: 'Account not found' });

    const profileObj = parseProfile(body.profile);
    if (!profileObj || typeof profileObj !== 'object') {
      return sendJson(res, 400, { error: 'Invalid profile payload.' });
    }
    record.profile = profileObj;
    record.updatedAt = Date.now();
    await redisCmd('SET', `gamesde:user:${sess.username}`, JSON.stringify(record));
    return sendJson(res, 200, { ok: true });
  }

  if (action === 'logout') {
    if (body.token) await redisCmd('DEL', `gamesde:sess:${String(body.token)}`);
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 400, { error: 'Unknown account action.' });
};
