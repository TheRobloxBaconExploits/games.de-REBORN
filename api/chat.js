import { supabase, readBody } from './_supabase.js';

const LINK_RE = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|io|gg|ly|me|xyz|co|ru|tk)\b/i;

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const { data, error } = await supabase
      .from('chat_messages')
      .select('id, "user", message, created_at')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) return res.status(500).json({ error: error.message });

    const formatted = (data || []).reverse().map(m => ({
      id: m.id,
      user: m.user,
      message: m.message,
      timestamp: new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }));
    return res.status(200).json(formatted);
  }

  if (req.method === 'POST') {
    const body = readBody(req);

    if (body.action === 'deleteMessage') {
      if (!process.env.ADMIN_CODE || body.code !== process.env.ADMIN_CODE) {
        return res.status(403).json({ error: 'Unauthorized' });
      }
      const { error } = await supabase.from('chat_messages').delete().eq('id', body.id);
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ ok: true });
    }

    if (body.action === 'chat') {
      // The name comes from the signed-in account, so nobody can type someone else's.
      let user = 'Anonymous';
      if (body.token) {
        const { data: acc } = await supabase.from('accounts')
          .select('username, token_expires_at').eq('token', String(body.token)).maybeSingle();
        if (acc && !(acc.token_expires_at && new Date(acc.token_expires_at) < new Date())) user = acc.username;
      }
      const message = String(body.message || '').trim().slice(0, 250);
      if (!message) return res.status(400).json({ error: 'Empty message' });
      if (LINK_RE.test(message)) return res.status(400).json({ error: "Links aren't allowed in chat." });

      const { error } = await supabase.from('chat_messages').insert({ user, message });
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ ok: true });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
