// Vercel serverless function — proxies AI requests to Anthropic.
// ANTHROPIC_API_KEY must be set in Vercel environment variables.
// Run locally with: npm run dev:full (uses vercel dev, not vite)
//
// Only a signed-in admin may use it (the AI Assistant page is admin-only), and
// the model and output length are fixed here. It used to need no sign-in,
// answer any website, and let the caller pick the model and length — an open
// door to the Anthropic bill.
const { requireRole } = require('./_lib/auth');

// The model the AI Assistant was built and tested with.
const MODEL = 'claude-haiku-4-5-20251001';
const MAX_TOKENS = 1024;
const MAX_PROMPT_CHARS = 20_000;

// The request may carry one user message of plain text, nothing else.
function promptFrom(body) {
  const messages = body?.messages;
  if (!Array.isArray(messages) || messages.length !== 1) return null;
  const [message] = messages;
  if (message?.role !== 'user' || typeof message.content !== 'string') return null;
  const content = message.content.trim();
  return content && content.length <= MAX_PROMPT_CHARS ? content : null;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'AI service is not configured. Set ANTHROPIC_API_KEY in Vercel environment variables.' });
  }

  const caller = await requireRole(req, ['admin']);
  if (caller.error) return res.status(caller.status).json({ error: caller.error });

  let body;
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  } catch {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  const prompt = promptFrom(body);
  if (!prompt) {
    return res.status(400).json({ error: `Send one message of up to ${MAX_PROMPT_CHARS.toLocaleString()} characters.` });
  }

  try {
    const upstream = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model:      MODEL,
        max_tokens: MAX_TOKENS,
        messages:   [{ role: 'user', content: prompt }],
      }),
    });

    const data = await upstream.json();

    if (!upstream.ok) {
      return res.status(502).json({ error: 'The AI service could not answer right now. Please try again.' });
    }

    return res.status(200).json({ content: data.content });
  } catch {
    return res.status(502).json({ error: 'The AI service could not be reached. Please try again.' });
  }
};

module.exports.promptFrom = promptFrom;
