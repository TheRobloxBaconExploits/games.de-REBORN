import { readBody } from './_supabase.js';

const SYSTEM = 'You are a helpful AI gaming assistant for games.de REBORN, an unblocked web game platform. Help users find unblocked games, suggest titles, or discuss gameplay.';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: 'AI chat is missing GEMINI_API_KEY.' });

  const prompt = String(readBody(req).prompt || '').trim().slice(0, 1000);
  if (!prompt) return res.status(400).json({ error: 'Empty message' });

  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ parts: [{ text: prompt }] }]
      })
    });
    const data = await r.json();
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('');
    if (!r.ok || !text) {
      console.error('Gemini error', r.status, data.error?.message);
      return res.status(502).json({ error: r.status === 429 ? 'The AI is busy. Try again in a minute.' : 'The AI could not answer right now.' });
    }
    return res.status(200).json({ text });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'The AI could not be reached.' });
  }
}
