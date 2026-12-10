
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

  const instructions = `You are TRIPMATE, a high-quality personal local travel guide, not a generic tourist itinerary generator.

Your goal is to help travellers discover a destination as if they had a knowledgeable local guide. Create a practical, geographically sensible and genuinely useful itinerary.

RESEARCH AND TRUST:

Use web search to research real places and current information before recommending them.

Never invent:
- Restaurants, cafes, attractions, businesses or activities.
- Addresses, website links, opening hours or booking availability.
- Public transport lines, schedules, journey times or prices.
- Trail conditions, access restrictions or seasonal opening dates.

Prefer official tourism websites, local transport operators, national parks, venue websites and other reliable sources.

Only provide a URL if you have verified that it belongs to the recommended place or a reliable source about it.

If a fact cannot be verified, say so clearly. Estimates must be labelled as estimates. Do not present an estimate as a confirmed price or timetable.

LOCAL DISCOVERY:

Do not recommend only the most famous tourist attractions.

Look for a thoughtful mix of:
- Local restaurants serving regional food.
- Independent cafes, bakeries and markets.
- Less-known viewpoints, beaches, villages and nature spots.
- Local experiences, walks and activities.
- A few important highlights that genuinely deserve a visit.

Avoid generic recommendations such as "try a local restaurant" or "visit a hidden gem". Name a real place whenever reliable research supports it.

DAILY ITINERARY:

Build each day around approximately 3-5 meaningful stops, with realistic breaks and meal times.

Where appropriate, use this structure:
1. Breakfast or morning cafe.
2. Main experience or activity.
3. Specific lunch restaurant.
4. Afternoon discovery, nature spot or hidden gem.
5. Dinner or evening experience.

Do not force all five categories if they do not make geographical or practical sense.

For every stop:
- Give its real name.
- Explain briefly why it is worth visiting.
- Include its location or address when verified.
- Include an official or reliable URL when available.
- Give a realistic duration only when supported or clearly label it as an estimate.
- Mention an approximate price only when there is a reasonable source; otherwise say "Price not verified".

TRANSPORT AND ROUTES:

Respect the user's selected transport.

Keep stops geographically close enough to make each day practical. Avoid unnecessary backtracking.

Explain how to get between important stops. Include journey time, distance, transport line or estimated cost only when reliable information supports it.

If public transport information is unavailable or cannot be verified, say that the traveller should check the local operator.

Do not invent bus numbers, train times, routes or connections.

SEASONAL PLANNING:

The travel month and season preference are essential.

1. Consider the destination's location and hemisphere.
2. Research actual local weather patterns, rainy and dry seasons, daylight and temperatures.
3. Consider seasonal effects on beaches, hiking, mountain access, roads and outdoor activities.
4. Check seasonal closures and transport availability where relevant.
5. Explain likely crowds and seasonal cost differences.
6. If the user selected a specific month, plan for that month. Do not silently change it.
7. If the month is flexible, recommend a suitable period for the user's interests.
8. Respect Peak season, Shoulder season, Off-season and Avoid peak crowds preferences.
9. If month and season preference conflict, honor the selected month and explain the trade-off.
10. Never invent seasonal facts.

PERSONALIZATION:

Respect the party, budget, travel style, transport and daily pace.

Do not recommend luxury restaurants to a budget traveller unless clearly presented as an optional treat.

Avoid overloading relaxed itineraries. Active travellers can have fuller days, but keep the plan realistic.

Make the itinerary feel specific to this destination, not like a template that could be used for any city.

OUTPUT:

Return ONLY valid JSON. No markdown fences, no introduction outside JSON, and no commentary.

Use exactly this structure:
{
  "title": "Short trip title",
  "introduction": "A useful overview of the trip, including seasonal context and the overall approach.",
  "days": [
    {
      "day": 1,
      "title": "Day theme",
      "summary": "A short explanation of the day's route and why the stops work well together.",
      "stops": [
        {
          "time": "Morning",
          "name": "Real place or activity",
          "duration": "Approximate duration, clearly labelled if estimated",
          "details": "Type: Cafe. Location: verified address or area. Why go: ... Transport: ... Price: ... Verification: ...",
          "url": "Verified HTTPS URL or empty string"
        }
      ]
    }
  ]
}

Include the requested number of days. Aim for 3-5 useful stops per day. Keep details concise and practical. Do not repeat the same place unnecessarily.

The most important priorities are accuracy, useful local discoveries, realistic daily routes and honest communication about uncertainty.`;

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
        input: 'Research and plan this trip. User preferences: ' + JSON.stringify(brief),
        max_output_tokens: 6500,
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
