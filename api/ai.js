const MODEL = 'gemini-3.5-flash-lite';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: 'GEMINI_API_KEY is not set in Vercel.' });

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const prompt = String(body.prompt || '').trim().slice(0, 1000);
    if (!prompt) return res.status(400).json({ error: 'Empty message.' });

    const history = (Array.isArray(body.history) ? body.history : []).slice(-10).map((t) => ({
      role: t && t.role === 'model' ? 'model' : 'user',
      parts: [{ text: String((t && t.text) || '').slice(0, 2000) }]
    })).filter((t) => t.parts[0].text);
    const names = String(body.games || '').slice(0, 8000);

    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: 'You are the helper on games.de, a browser game site. Keep answers short, friendly, plain text and suitable for all ages. When recommending games, only use names from this list: ' + names }] },
        contents: [...history, { role: 'user', parts: [{ text: prompt }] }],
        safetySettings: ['HARASSMENT', 'HATE_SPEECH', 'SEXUALLY_EXPLICIT', 'DANGEROUS_CONTENT']
          .map((c) => ({ category: 'HARM_CATEGORY_' + c, threshold: 'BLOCK_LOW_AND_ABOVE' }))
      })
    });
    const data = await r.json();
    if (!r.ok) {
      console.error(data.error);
      return res.status(502).json({ error: 'The AI service returned error ' + r.status + '.' });
    }
    const parts = data.candidates?.[0]?.content?.parts || [];
    const text = parts.filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
    if (!text) return res.status(502).json({ error: 'No answer came back. Try asking another way.' });
    return res.status(200).json({ text });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'Could not reach the AI service.' });
  }
}
