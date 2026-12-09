// Modern Netlify Functions (default export) must return a standard Response object.
const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
});

// Netlify stops synchronous functions after 60 seconds, so give up on OpenAI a little earlier
// and return a JSON error instead of letting the platform respond with an HTML error page.
const UPSTREAM_TIMEOUT_MS = 55_000;

const parseItinerary = (text) => {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try { return JSON.parse(cleaned); } catch {}
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON object found');
  return JSON.parse(cleaned.slice(start, end + 1));
};

export default async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return json(503, { error: 'The AI planner is not configured yet. Add OPENAI_API_KEY in Netlify environment variables.' });

  let trip;
  try { trip = await request.json(); } catch { return json(400, { error: 'Please check the trip details and try again.' }); }
  const destination = String(trip.destination || '').trim().slice(0, 100);
  const days = Math.min(14, Math.max(1, Number.parseInt(trip.days, 10) || 5));
  if (!destination) return json(400, { error: 'Please enter a destination.' });

  const brief = {
    destination,
    days,
    party: String(trip.party || 'Two adults').slice(0, 40),
    style: String(trip.style || 'A balanced mix of experiences').slice(0, 180),
    budget: String(trip.budget || 'Moderate').slice(0, 40),
    transport: String(trip.transport || 'Not sure yet').slice(0, 80),
    pace: String(trip.pace || 'Balanced').slice(0, 80),
    notes: String(trip.notes || '').slice(0, 1000)
  };

  const instructions = `You are TRIPMATE, a careful travel itinerary planner. Create a useful, realistic day-by-day itinerary from the user's preferences. Use web search to research real places and current official/trusted information. Never invent a venue, trail, transport service, URL, opening hours, price, distance or travel time. If a detail cannot be verified, say it needs checking rather than guessing. Keep each day geographically sensible and avoid overloading the schedule. Respect the selected transport and budget. Return ONLY valid JSON matching this shape: {"title":"short trip title","introduction":"2-3 sentence overview","days":[{"day":1,"title":"day theme","summary":"short practical overview","stops":[{"time":"Morning","name":"real place or activity","duration":"approximate duration only if supported","details":"why go and practical note; clearly mark anything unverified","url":"official or trusted https URL, only if verified"}]}]}. Include 3-5 stops per day, with meal/rest breaks where sensible. Do not claim a route is verified unless you have reliable evidence. If using web search, prioritize official tourism, park, transport and venue sources.`;

  try {
    const upstream = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-5.4-mini',
        tools: [{ type: 'web_search' }],
        instructions,
        input: `Plan this trip using current research. User preferences: ${JSON.stringify(brief)}`,
        max_output_tokens: 5000,
        store: false
      })
    });
    let raw;
    try { raw = await upstream.json(); } catch { raw = null; }
    if (!upstream.ok) {
      const message = raw?.error?.message || 'The AI service could not complete the request.';
      console.error(`OpenAI request failed with status ${upstream.status}: ${message}`);
      return json(upstream.status === 429 ? 429 : 502, { error: message });
    }
    if (!raw) return json(502, { error: 'The AI service returned an unreadable response. Please try again.' });
    const outputText = raw.output_text || (raw.output || []).flatMap(item => item.content || []).filter(part => part.type === 'output_text').map(part => part.text).join('\n');
    if (!outputText) {
      console.error(`OpenAI returned no output text (status: ${raw.status || 'unknown'})`);
      return json(502, { error: 'The AI returned an empty itinerary. Please try again.' });
    }
    let itinerary;
    try {
      itinerary = parseItinerary(outputText);
    } catch {
      console.error(`Could not parse itinerary JSON (response status: ${raw.status || 'unknown'})`);
      return json(502, { error: 'The AI response could not be formatted as an itinerary. Please try again.' });
    }
    return json(200, { itinerary });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      console.error('OpenAI request timed out');
      return json(504, { error: 'The AI planner took too long to respond. Please try again, or plan fewer days.' });
    }
    console.error('Could not reach OpenAI:', error?.message || error);
    return json(502, { error: 'Could not reach the AI service. Please try again in a moment.' });
  }
};
// Trigger a fresh Netlify deploy
