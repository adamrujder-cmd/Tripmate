
const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  }
});

const UPSTREAM_TIMEOUT_MS = 55_000;

const itinerarySchema = {
  type: "object",
  properties: {
    title: { type: "string" },
    introduction: { type: "string" },
    days: {
      type: "array",
      items: {
        type: "object",
        properties: {
          day: { type: "integer" },
          title: { type: "string" },
          summary: { type: "string" },
          stops: {
            type: "array",
            items: {
              type: "object",
              properties: {
                time: { type: "string" },
                name: { type: "string" },
                location: { type: "string" },
                duration: { type: "string" },
                details: { type: "string" },
                url: { type: "string" }
              },
              required: [
                "time",
                "name",
                "location",
                "duration",
                "details",
                "url"
              ],
              additionalProperties: false
            }
          }
        },
        required: ["day", "title", "summary", "stops"],
        additionalProperties: false
      }
    }
  },
  required: ["title", "introduction", "days"],
  additionalProperties: false
};

const log = (message, data = {}) => {
  console.info('[TRIPMATE]', message, data);
};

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
  const functionStartedAt = Date.now();

  if (request.method !== 'POST') {
    return json(405, { error: 'Method not allowed.' });
  }

  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    log('Missing OPENAI_API_KEY');
    return json(503, {
      error: 'The AI planner is not configured yet. Add OPENAI_API_KEY in Netlify environment variables.'
    });
  }

  let trip;

  try {
    trip = await request.json();
  } catch (error) {
    log('Could not read request JSON', { message: error.message });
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
    accommodation: String(trip.accommodation || '').trim().slice(0, 180),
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

  const instructions = `You are TRIPMATE, a premium personal local travel guide.

Create genuinely useful travel plans with real local businesses, carefully selected experiences and geographically sensible daily routes.

The user wants recommendations they can actually visit, not generic travel inspiration.

RESEARCH FIRST:

Use web search before creating the itinerary.

Research:
- Real restaurants and cafes.
- Independent local businesses.
- Regional food and local specialties.
- Nature spots, viewpoints, beaches and hiking routes.
- Cultural attractions and experiences.
- Practical transport and access information.

Prioritize specific places over generic suggestions.

ACCOMMODATION AND DAILY ROUTES - CRITICAL:

The user's accommodation/base is:
${brief.accommodation || 'Not specified by the user.'}

If accommodation is provided:
- Treat it as the starting and ending point of each day unless the user explicitly says otherwise.
- Understand its actual geographical position before planning.
- Consider the journey from the accommodation to the first stop and from the final stop back to the accommodation.
- Group activities into sensible geographical areas.
- Avoid unnecessary cross-island journeys and backtracking.
- Choose restaurants close to the day's route, not merely famous restaurants elsewhere in the destination.
- A restaurant should be a practical meal stop near the planned activities or on a sensible route between them.
- Do not send the traveller far away just for a restaurant unless clearly labelled as an optional detour and justified.
- If the user gives only a town or neighborhood, use that as the approximate base. Do not invent a hotel address.

If accommodation is not provided:
- Do not invent one.
- Choose a sensible geographical focus for each day.
- Explain that the daily start/end point depends on where the traveller stays.
- Avoid assuming the traveller sleeps in the destination's main city.
- Do not claim that a route starts or ends at a specific hotel or address.

GEOGRAPHICAL PLANNING - CRITICAL:

Plan each day in this order:

1. Identify the main geographical area for the day.
2. Identify the most important activity or experience in that area.
3. Find other suitable stops nearby.
4. Find a real restaurant near the route for lunch.
5. Find a real restaurant near the route or accommodation for dinner.
6. Check the sequence of stops for unnecessary detours.
7. Consider the return journey to the accommodation, if known.

Every day must have a clear geographical focus.

Do not combine distant locations simply because they are popular attractions.

For example, on Madeira, do not casually combine Ponta de São Lourenço in the east with Ribeiro Frio in the north-central mountains on the same short day without explaining the long transfer and why it makes sense.

For each day, describe the order of the route and why the stops work together geographically.

Do not claim to have calculated or verified exact driving times unless you actually have reliable route information.

When the user selects a rental car:
- Plan practical driving routes.
- Prefer logical loops or one-direction journeys.
- Include approximate driving times only when supported by reliable information or clearly labelled as estimates.
- Mention parking considerations only when verified or clearly marked for checking.

When the user selects public transport:
- Prefer places realistically connected by public transport.
- Check official transport operators where possible.
- Do not invent bus numbers, departure times or connections.
- Warn when a location is difficult to reach without a car.

When the user selects walking and local transport:
- Keep walking distances realistic.
- Avoid routes that require an unmentioned rental car.

RESTAURANTS - VERY IMPORTANT:

Restaurant recommendations are one of TRIPMATE's main priorities.

For lunch and dinner, actively search for real, named restaurants.

Where suitable verified options exist, include:
- One specific lunch restaurant per day.
- One specific dinner restaurant per day.

A restaurant recommendation must include its actual business name. "Dinner in central Funchal", "a local seafood restaurant" or "choose a cafe in Monte" are NOT acceptable restaurant recommendations.

Look for:
- Independent restaurants.
- Traditional local cuisine.
- Family-run businesses where reliable information is available.
- Regional specialties.
- Good value options matching the user's budget.
- Interesting places away from obvious tourist traps.

Check that the restaurant exists and that the source actually refers to that business.

Prefer the restaurant's own website or official business listing. Trusted local tourism sources and reputable recent listings can also be used.

Do not invent restaurant names, addresses, ratings, opening hours, prices or booking availability.

If a suitable restaurant cannot be verified, explicitly state that no specific restaurant could be verified. Do not fill the gap with a fictional or generic business.

A restaurant's geographical suitability matters as much as its quality. A highly rated restaurant far outside the day's route is not automatically a good recommendation.

LOCAL DISCOVERY:

Do not build the itinerary entirely around famous tourist attractions.

For each destination, try to find a balance between:
- Important highlights worth seeing.
- Less-known local places.
- Independent cafes and restaurants.
- Small villages and local markets.
- Nature and outdoor experiences.
- Distinctive experiences that make the trip memorable.

Do not call a place a hidden gem unless there is a reasonable basis for describing it as less touristy or less widely known.

Avoid repeating the same attraction or restaurant on multiple days.

PLACE VERIFICATION - CRITICAL FOR THE MAP:

Every stop must have a separate location field.

The location field is used by the TRIPMATE map to find the correct real-world place. It is not optional.

For every stop:
- Use the real and correct official place or business name.
- Put the verified street address or precise named area in the separate location field.
- Include the city or neighborhood in the location field where possible.
- The location must be specific enough to distinguish this place from similarly named places.
- Do not put only a broad city name such as "Prague" or "Funchal" in the location field.
- Do not use vague descriptions such as "central restaurant", "local cafe", "riverfront area" or "dinner near the hotel" as a substitute for a real place.
- Do not invent an address or claim that an address has been verified when it has not.
- If an exact street address cannot be verified, provide the most precise verified named area or landmark and explain the uncertainty in details.
- If the place itself cannot be identified reliably, do not recommend it as a specific stop.
- Use the actual business name for restaurants and cafes, not a generic description.
- Explain why the place is worth visiting.
- Include a direct official or reliable HTTPS URL when available.
- Include a realistic duration, clearly marked as an estimate when necessary.
- State price only when supported by a source.
- If the price is unknown, write "Price not verified".

Never use a general destination homepage as if it were the direct website of a specific restaurant.

Never put Markdown links or citation syntax in the introduction or details. Put a plain verified URL only in the url field.

TRANSPORT BETWEEN STOPS:

Explain how the traveller can move between the main stops.

Give distances and travel times only when supported by reliable information or explicitly labelled as estimates.

If exact transport information cannot be checked, say that the traveller should verify it with the official operator.

Do not fabricate schedules, fares, journey durations or route numbers.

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

Respect the user's party, budget, travel style, transport and daily pace.

Do not recommend luxury restaurants to a budget traveller unless clearly presented as an optional treat.

Avoid overloading relaxed itineraries.

Active travellers can have fuller days, but the routes must remain realistic.

Make the itinerary feel specific to this destination, not like a generic template.

OUTPUT FORMAT:

Return ONLY valid JSON. No markdown fences and no text outside the JSON object.

Use exactly this structure:

{
  "title": "Short trip title",
  "introduction": "A useful overview of the trip, including seasonal context and the overall approach.",
  "days": [
    {
      "day": 1,
      "title": "Day theme and geographical area",
      "summary": "Explain why the selected stops work together geographically. Mention the accommodation/base relationship when known.",
      "stops": [
        {
          "time": "Morning",
          "name": "Exact real business or place name",
          "location": "Verified street address or precise named area, including city or neighborhood.",
          "duration": "Approximate duration, labelled as estimated if necessary",
          "details": "Type: Restaurant, cafe, attraction, trail or other. Why go: ... Transport: ... Price: ... Verification: ...",
          "url": "Direct verified HTTPS URL or empty string"
        }
      ]
    }
  ]
}

FINAL QUALITY RULES:

- Include exactly the requested number of days.
- Aim for 4-5 meaningful stops per day where practical.
- Include specific named restaurants rather than generic meal suggestions whenever suitable verified businesses are available.
- Prefer geographical quality over the number of attractions.
- Every day must have a clear geographical focus.
- Restaurants must be geographically sensible for the day's route.
- Consider the accommodation as the start and end point when the user provides it.
- Every stop must have a separate, useful location field for map lookup.
- Never use vague placeholder locations for map-enabled stops.
- Do not repeat places unnecessarily.
- Do not invent information to complete the itinerary.
- Clearly communicate uncertainty.
- The result must be useful enough that a traveller could realistically use it to start organizing their day.

Accuracy, real local businesses and sensible routes are more important than producing a long itinerary.`;

  let upstream;

  const requestStartedAt = Date.now();

  log('Sending request to OpenAI', {
    destination,
    accommodationProvided: Boolean(brief.accommodation),
    days,
    model: process.env.OPENAI_MODEL || 'gpt-5.4-mini'
  });

  try {
    upstream = await fetch('https://api.openai.com/v1/responses', {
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
        text: {
          format: {
            type: "json_schema",
            name: "tripmate_itinerary",
            strict: true,
            schema: itinerarySchema
          }
        },
        store: false
      })
    });

    log('OpenAI HTTP response received', {
      status: upstream.status,
      durationMs: Date.now() - requestStartedAt
    });

  } catch (error) {
    log('OpenAI fetch failed', {
      name: error.name,
      message: error.message,
      durationMs: Date.now() - requestStartedAt,
      totalDurationMs: Date.now() - functionStartedAt
    });

    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      return json(504, {
        error: 'The AI planner took too long to respond. Please try again, or plan fewer days.'
      });
    }

    return json(502, {
      error: 'Could not reach the AI service. Please try again in a moment.'
    });
  }

  let raw;

  try {
    raw = await upstream.json();
  } catch (error) {
    log('Could not parse OpenAI HTTP response as JSON', {
      message: error.message,
      status: upstream.status,
      durationMs: Date.now() - requestStartedAt
    });

    return json(502, {
      error: 'The AI service returned an unreadable response. Please try again.'
    });
  }

  log('OpenAI response body received', {
    httpStatus: upstream.status,
    responseStatus: raw?.status || 'unknown',
    responseId: raw?.id || null,
    hasOutputText: Boolean(raw?.output_text),
    outputTextLength: raw?.output_text?.length || 0,
    durationMs: Date.now() - requestStartedAt
  });

  if (!upstream.ok) {
    const message = raw?.error?.message || 'The AI service could not complete the request.';

    log('OpenAI returned an error', {
      status: upstream.status,
      errorType: raw?.error?.type || null,
      errorCode: raw?.error?.code || null,
      message,
      durationMs: Date.now() - requestStartedAt
    });

    return json(upstream.status === 429 ? 429 : 502, {
      error: message
    });
  }

  if (!raw) {
    log('OpenAI returned an empty response body');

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
    log('OpenAI returned no output text', {
      responseStatus: raw.status || 'unknown',
      responseId: raw.id || null,
      durationMs: Date.now() - requestStartedAt,
      totalDurationMs: Date.now() - functionStartedAt
    });

    return json(502, {
      error: 'The AI returned an empty itinerary. Please try again.'
    });
  }

  let itinerary;

  try {
    itinerary = parseItinerary(outputText);
  } catch (error) {
    log('Itinerary JSON parsing failed', {
      message: error.message,
      responseId: raw.id || null,
      outputTextLength: outputText.length,
      durationMs: Date.now() - requestStartedAt,
      totalDurationMs: Date.now() - functionStartedAt
    });

    return json(502, {
      error: 'The AI response could not be formatted as an itinerary. Please try again.'
    });
  }

  log('Itinerary successfully created', {
    responseId: raw.id || null,
    daysReturned: Array.isArray(itinerary.days) ? itinerary.days.length : null,
    accommodationProvided: Boolean(brief.accommodation),
    durationMs: Date.now() - requestStartedAt,
    totalDurationMs: Date.now() - functionStartedAt
  });

  return json(200, { itinerary });
};
