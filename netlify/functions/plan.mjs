
// Modern Netlify Functions must return a standard Response object.
const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  }
});

const UPSTREAM_TIMEOUT_MS = 55_000;

const parseItinerary = (text) => {
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {}

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');

  if (start === -1 || end <= start) {
    throw new Error('No JSON object found');
  }

  return JSON.parse(cleaned.slice(start, end + 1));
};

export default async (request) => {
  if (request.method !== 'POST') {
    return json(405, { error: 'Method not allowed.' });
  }

  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    return json(503, {
      error: 'The AI planner is not configured yet. Add OPENAI_API_KEY in Netlify environment variables.'
    });
  }

  let trip;

  try {
    trip = await request.json();
  } catch {
    return json(400, {
      error: 'Please check the trip details and try again.'
    });
  }

  const destination = String(trip.destination || '').trim().slice(0, 100);
  const days = Math.min(14, Math.max(1, Number.parseInt(trip.days, 10) || 5));

  if (!destination) {
    return json(400, { error: 'Please enter a destination.' });
  }

  const brief = {
    destination,
    days,
    travelMonth: String(trip.travelMonth || 'Flexible / not decided').slice(0, 40),
    seasonPreference: String(trip.seasonPreference || 'Recommend the best season').slice(0, 60),
    party: String(trip.party || 'Two adults').slice(0, 40),
    style: String(trip.style || 'A balanced mix of experiences').slice(0, 180),
    budget: String(trip.budget || 'Moderate').slice(0, 40),
    transport: String(trip.transport || 'Not sure yet').slice(0, 80),
    pace: String(trip.pace || 'Balanced').slice(0, 80),
    notes: String(trip.notes || '').slice(0, 1000)
  };

  const instructions = `You are TRIPMATE, a careful travel itinerary planner. Create a useful, realistic day-by-day itinerary from the user's preferences.

IMPORTANT SEASONAL PLANNING:

The travel month and season preference are essential parts of the trip request. Research the destination's actual seasonal conditions and adapt the itinerary accordingly.

1. Consider the destination's location and hemisphere. Do not assume that summer, winter or traditional four-season patterns apply everywhere.
2. Research destination-specific weather patterns, rainy and dry seasons, monsoons where relevant, temperatures, daylight hours and seasonal conditions.
3. Consider how the season affects hiking trails, beaches, swimming, outdoor activities, mountain access, road conditions and nature experiences.
4. Check seasonal opening periods, closures, transport availability and relevant restrictions.
5. Explain likely differences in visitor numbers, crowds, accommodation prices and general travel costs.
6. If the user selects a specific month, plan for that month. Do not silently move the trip to another month.
7. If the month is flexible and the preference is to recommend the best season, recommend the most suitable travel period for the user's interests and explain why.
8. Respect the user's season preference:
   - Peak season: prioritize the main travel season and explain its benefits and disadvantages.
   - Shoulder season: look for a good balance between weather, crowds and prices.
   - Off-season: prioritize suitable experiences outside the main tourist season and clearly explain limitations.
   - Avoid peak crowds: prefer quieter periods and less crowded alternatives where practical.
   - Recommend the best season: choose the period that best matches the destination and user's travel style.
9. If the requested month conflicts with the preferred season, honor the requested month and clearly explain the trade-off.
10. Never invent seasonal facts. Use web search to verify important information. If reliable information is unavailable, clearly say that the detail needs checking.

TRIP PLANNING:

Use web search to research real places and current official or trusted information. Never invent a venue, trail, transport service, URL, opening hours, price, distance or travel time. If a detail cannot be verified, say it needs checking rather than guessing.

Keep each day geographically sensible and avoid overloading the schedule. Respect the selected transport, budget, travel style and daily pace. Include practical alternatives when seasonal weather could affect the plan.

Return ONLY valid JSON matching this shape:
{"title":"short trip title","introduction":"2-3 sentence overview including seasonal context where relevant","days":[{"day":1,"title":"day theme","summary":"short practical overview","stops":[{"time":"Morning","name":"real place or activity","duration":"approximate duration only if supported","details":"why go and practical note; include relevant seasonal advice and clearly mark anything unverified","url":"official or trusted https URL, only if verified"}]}]}

Include 3-5 stops per day, with meal and rest breaks where sensible. Do not claim a route is verified unless you have reliable evidence. If using web search, prioritize official tourism, park, transport and venue sources.`;

  try {
    const upstream = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + apiKey,
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-5.4-mini',
        tools: [{ type: 'web_search' }],
        instructions: instructions,
        input: 'Plan this trip using current research. User preferences: ' + JSON.stringify(brief),
        max_output_tokens: 5000,
        store: false
      })
    });

    let raw;

    try {
      raw = await upstream.json();
    } catch {
      raw = null;
    }

    if (!upstream.ok) {
      const message = raw?.error?.message || 'The AI service could not complete the request.';

      console.error(
        'OpenAI request failed with status ' + upstream.status + ': ' + message
      );

      return json(upstream.status === 429 ? 429 : 502, {
        error: message
      });
    }

    if (!raw) {
      return json(502, {
        error: 'The AI service returned an unreadable response. Please try again.'
      });
    }

    const outputText = raw.output_text || (raw.output || [])
      .flatMap(item => item.content || [])
      .filter(part => part.type === 'output_text')
      .map(part => part.text)
      .join('\n');

    if (!outputText) {
      console.error(
        'OpenAI returned no output text (status: ' + (raw.status || 'unknown') + ')'
      );

      return json(502, {
        error: 'The AI returned an empty itinerary. Please try again.'
      });
    }

    let itinerary;

    try {
      itinerary = parseItinerary(outputText);
    } catch {
      console.error(
        'Could not parse itinerary JSON (response status: ' + (raw.status || 'unknown') + ')'
      );

      return json(502, {
        error: 'The AI response could not be formatted as an itinerary. Please try again.'
      });
    }

    return json(200, { itinerary });

  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      console.error('OpenAI request timed out');

      return json(504, {
        error: 'The AI planner took too long to respond. Please try again, or plan fewer days.'
      });
    }

    console.error(
      'Could not reach OpenAI:',
      error?.message || error
    );

    return json(502, {
      error: 'Could not reach the AI service. Please try again in a moment.'
    });
  }
};

// Trigger a fresh Netlify deploy
