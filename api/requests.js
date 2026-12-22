import { supabase, readBody } from './_supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const body = readBody(req);

  if (body.action === 'submit') {
    const name = String(body.name || '').trim().slice(0, 60);
    const url = String(body.url || '').trim().slice(0, 300);
    if (!name) return res.status(400).json({ error: 'Game name required' });

    const { error } = await supabase.from('game_requests').insert({ name, url });
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ ok: true });
  }

  if (body.action === 'list') {
    if (!process.env.ADMIN_CODE || body.code !== process.env.ADMIN_CODE) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    const { data, error } = await supabase
      .from('game_requests')
      .select('id, name, url, created_at')
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });
    const requests = (data || []).map(r => ({
      id: r.id,
      name: r.name,
      url: r.url,
      created: r.created_at
    }));
    return res.status(200).json({ requests });
  }

  if (body.action === 'dismiss') {
    if (!process.env.ADMIN_CODE || body.code !== process.env.ADMIN_CODE) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    const { error } = await supabase.from('game_requests').delete().eq('id', body.id);
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ ok: true });
  }

  return res.status(400).json({ error: 'Unknown action' });
}
