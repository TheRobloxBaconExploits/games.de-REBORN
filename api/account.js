import crypto from 'node:crypto';
import { supabase, readBody } from './_supabase.js';

const USER_RE = /^[a-z0-9_]{3,20}$/;
const hashKey = (k) => crypto.createHash('sha256').update(String(k)).digest('hex');
const newToken = () => crypto.randomBytes(24).toString('hex');
const expiresIn30d = () => new Date(Date.now() + 30 * 864e5).toISOString();

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const body = readBody(req);
  const { action } = body;

  if (action === 'register') {
    const username = String(body.username || '').trim().toLowerCase();
    if (!USER_RE.test(username)) return res.status(400).json({ error: 'Invalid username.' });
    if (!body.key) return res.status(400).json({ error: 'Missing password key.' });

    const { data: existing } = await supabase.from('accounts').select('username').eq('username', username).maybeSingle();
    if (existing) return res.status(409).json({ error: 'Username already taken.' });

    const token = newToken();
    const profile = typeof body.profile === 'string' ? JSON.parse(body.profile) : (body.profile || {});
    const { error } = await supabase.from('accounts').insert({
      username,
      key_hash: hashKey(body.key),
      profile,
      token,
      token_expires_at: expiresIn30d()
    });
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ ok: true, username, token, profile });
  }

  if (action === 'login') {
    const username = String(body.username || '').trim().toLowerCase();
    const { data: acc } = await supabase.from('accounts').select('*').eq('username', username).maybeSingle();
    if (!acc || acc.key_hash !== hashKey(body.key)) {
      return res.status(401).json({ error: 'Wrong username or password.' });
    }
    const token = newToken();
    await supabase.from('accounts')
      .update({ token, token_expires_at: expiresIn30d() })
      .eq('username', username);

    return res.status(200).json({ ok: true, username, token, profile: acc.profile });
  }

  if (action === 'loadProfile' || action === 'saveProfile' || action === 'logout') {
    const token = String(body.token || '');
    if (!token) return res.status(401).json({ expired: true, error: 'Session expired.' });

    const { data: acc } = await supabase.from('accounts').select('*').eq('token', token).maybeSingle();
    if (!acc || (acc.token_expires_at && new Date(acc.token_expires_at) < new Date())) {
      return res.status(401).json({ expired: true, error: 'Session expired.' });
    }

    if (action === 'logout') {
      await supabase.from('accounts').update({ token: null, token_expires_at: null }).eq('username', acc.username);
      return res.status(200).json({ ok: true });
    }
    if (action === 'loadProfile') {
      return res.status(200).json({ ok: true, profile: acc.profile });
    }
    if (action === 'saveProfile') {
      const profile = typeof body.profile === 'string' ? JSON.parse(body.profile) : (body.profile || {});
      await supabase.from('accounts').update({ profile }).eq('username', acc.username);
      return res.status(200).json({ ok: true });
    }
  }

  return res.status(400).json({ error: 'Unknown action' });
}
