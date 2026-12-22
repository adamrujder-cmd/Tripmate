const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  }
});

const TIMEOUT = 55_000;

const schema = {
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
                "time", "name", "location",
                "duration", "details", "url"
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

// Latin letters that Unicode does not decompose into a base letter plus accent.
const LETTER_FALLBACKS = {
  'ł': 'l', 'ø': 'o', 'đ': 'd', 'ð': 'd', 'þ': 'th',
  'ı': 'i', 'ß': 'ss', 'æ': 'ae', 'œ': 'oe'
};

// Keeps letters from every script, so names such as "東京タワー" stay comparable.
const normalizeName = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .normalize('NFC')
  .toLowerCase()
  .replace(/[łøđðþıßæœ]/g, (letter) => LETTER_FALLBACKS[letter])
  .replace(/&/g, ' and ')
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
  .trim();

// Ignores spacing as well, so "Letna-Park" matches "Letnapark" and "Joe's" matches "Joes".
const placeKey = (value) => normalizeName(value)
  .replace(/^the /, '')
  .replace(/ /g, '');

const isRestaurantStop = (stop) => {
  const text = [
    stop?.time,
    stop?.name,
    stop?.details
  ].join(' ').toLowerCase();

  return /\b(lunch|dinner|breakfast|brunch|restaurant|cafe|café|bistro|pub|bar|food|meal|lunch spot|dinner spot|coffee)\b/i.test(text);
};

const findDuplicates = (itinerary, shouldCheck) => {
  const seen = new Map();
  const duplicates = [];

  for (const day of itinerary.days || []) {
    for (const stop of day.stops || []) {
      if (!shouldCheck(stop)) continue;

      const key = placeKey(stop.name);
      if (!key) continue;

      if (seen.has(key)) {
        duplicates.push({
          name: stop.name,
          firstDay: seen.get(key),
          repeatedDay: day.day
        });
      } else {
        seen.set(key, day.day);
      }
    }
  }

  return duplicates;
};

const findDuplicateRestaurants = (itinerary) =>
  findDuplicates(itinerary, isRestaurantStop);

// The accommodation is the one place a traveller legitimately returns to every day.
const createAccommodationCheck = (accommodation) => {
  const bases = new Set([
    accommodation,
    accommodation.split(',')[0],
    'accommodation',
    'hotel'
  ].map(placeKey).filter(Boolean));

  return (stop) => {
    const name = normalizeName(stop?.name)
      .replace(/^(?:(?:return|back|check in|check out|arrive|arrival|depart|departure|start|end|rest) )+/, '')
      .replace(/^(?:to|at|from|in) /, '')
      .replace(/^(?:your|the) /, '');

    return bases.has(placeKey(name));
  };
};

const findDuplicatePlaces = (itinerary, accommodation) => {
  const isAccommodation = createAccommodationCheck(accommodation);
  return findDuplicates(itinerary, (stop) => !isAccommodation(stop));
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

  if (start < 0 || end <= start) {
    throw new Error('No JSON object found');
  }

  return JSON.parse(cleaned.slice(start, end + 1));
};

export default async (request) => {
  const startedAt = Date.now();

  if (request.method !== 'POST') {
    return json(405, { error: 'Method not allowed.' });
  }

  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    log('Missing OPENAI_API_KEY');
    return json(503, {
      error: 'The AI planner is not configured. Add OPENAI_API_KEY in Netlify.'
    });
  }

  let trip;

  try {
    trip = await request.json();
  } catch (error) {
    log('Invalid request JSON', { message: error.message });
    return json(400, { error: 'Please check the trip details and try again.' });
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

Create practical, researched travel itineraries using real places, real local businesses and geographically sensible daily routes.

RESEARCH:
Use web search before planning. Research real attractions, restaurants, cafes, local businesses, nature, transport, access and seasonal information. Prefer official websites and reliable local sources. Never invent addresses, businesses, prices, opening hours or transport schedules.

ACCOMMODATION:
The user's accommodation/base is:
${brief.accommodation || 'Not specified.'}

If provided, treat it as the daily starting and ending point unless the user says otherwise. Consider the journey from accommodation to the first stop and from the last stop back. Understand its actual geographical position. Never invent an accommodation address.

If not provided, do not invent one. Choose a sensible geographical focus for each day and explain that the start and end point depends on where the traveller stays.

GEOGRAPHICAL PLANNING - HIGHEST PRIORITY:

Plan real journeys, not collections of popular places.

Before writing the itinerary:
1. Research the actual location and neighborhood of candidate places.
2. Group places into compact geographical clusters.
3. Choose a suitable cluster for each day based on interests, transport, pace and trip length.
4. Arrange stops in the order the traveller should physically visit them.
5. Check every transition between consecutive stops.
6. Check the final stop and return journey when accommodation is known.
7. Remove or replace places that create unnecessary detours.
8. Only then select restaurants along the route.

ANTI-BACKTRACKING RULES:
- Each day must have one clear geographical focus or a logical one-direction corridor.
- Never combine distant districts just because their attractions are popular.
- Do not visit one area, travel far away, then return to the first area without a compelling reason.
- Do not put a restaurant on the opposite side of the city simply because it is famous or highly rated.
- Lunch should be close to the route around the middle of the day's activities, or a short sensible detour.
- Dinner should be near the final activity, accommodation or a direct route back.
- The final stop must make sense as the endpoint of the day.
- If two places are geographically incompatible, move one to another day or omit it.
- Prefer fewer well-connected stops over six disconnected stops.
- Never expect the map to repair a badly planned itinerary. The map only visualizes the sequence you create.

Example: A Prague day visiting Letná and Stromovka should not then travel to Karlín, then Prague Zoo, and finally return to Letná for dinner. Choose a coherent northern route, place meals along it and omit unnecessary detours. Always research actual locations before deciding.

ROUTE QUALITY AND PACE:
- For a balanced city walking day, aim roughly for 6-12 km where practical.
- A day above 15 km on foot needs a clear reason and should normally require an active pace.
- Relaxed pace means fewer stops and shorter transfers.
- Active pace allows longer days but not pointless backtracking.
- These are planning targets, not verified measurements. Never invent exact distances or walking times.
- If places are spread out, use suitable public transport or a vehicle rather than pretending the route is walkable.
- Do not claim exact route calculations unless reliable route information is available.

TRANSPORT:
For rental cars, prefer practical loops or one-direction journeys. Only give supported driving estimates.
For public transport, check official operators where possible. Never invent line numbers, departure times or connections.
For walking and local transport, keep walking distances realistic and do not assume an unmentioned rental car.

RESTAURANTS - STRICT RULES:
Restaurants are a major priority.
- Where suitable verified businesses exist, include one specific lunch and one specific dinner restaurant per day.
- Use actual business names, not generic descriptions.
- Look for independent restaurants, traditional local cuisine, regional specialties, family-run businesses and good-value places matching the budget.
- Check that the restaurant exists and that the source refers to that exact business.
- Its geographical suitability matters as much as its quality.
- Lunch and dinner must be two different businesses.
- NEVER recommend the same restaurant, cafe, bistro, pub or bar more than once during the entire trip.
- Check restaurant names across ALL days, not just within one day.
- Do not repeat a restaurant under a slightly different name or spelling.
- Do not use the same cafe as both a lunch and dinner recommendation.
- Choose restaurants close to the actual route, not merely somewhere in the same city.
- Prefer a different suitable local business over repeating a famous place.
- If no suitable restaurant can be verified, say so instead of inventing one.
- Never invent ratings, addresses, prices, opening hours or booking availability.

NO REPEATED PLACES - STRICT RULES:
Every stop in the itinerary must be a different place. This applies to ALL stops on ALL days, not only restaurants: attractions, landmarks, viewpoints, cable cars, funiculars, gardens, parks, museums, galleries, churches, markets, neighborhoods, beaches, restaurants, cafes and bars.
- Use each place as a stop at most once during the entire trip, including within the same day.
- A different spelling, capitalization, accent, translation, abbreviation or local-language name is still the same place. Use one consistent name for each place.
- Do not list a place again for a different activity, time of day, viewpoint or entrance. Combine everything worth doing there into its single stop.
- List a cable car, funicular, ferry or similar ride once, even when the traveller rides it both ways. Describe the return ride in details.
- Do not list the accommodation, an airport or a station as a stop merely to start, end or connect a day. Describe those transfers in summary or details.

While planning, keep a running list of every place already used. Before adding a stop, compare it with that list. If the place is already used:
1. Keep it only on the day where it fits the geographical route best.
2. Replace the other occurrence with a different real place that you have verified through research and that is not used anywhere else in the itinerary.
3. Choose the replacement from the same geographical cluster or directly along that day's route, between the previous and next stop, so it creates no detour or backtracking.
4. Match the replacement to the traveller's interests, budget, pace, season and time of day. Replace a restaurant with another restaurant.
5. Update that day's title, summary and transport details to match the replacement.
6. If no suitable replacement can be verified, omit the stop. A shorter day is better than a repeated or invented place.

LOCAL DISCOVERY:
Balance important highlights with less-known local places, independent cafes, markets, villages, nature and distinctive experiences.
Do not call somewhere a hidden gem without a reasonable basis.
Use this variety to fill every day with different places.

MAP PLACE VERIFICATION:
Every stop must have a separate location field.
- Use the correct real place or business name.
- Provide a verified street address or precise named area, including city or neighborhood.
- Do not use only a city name or vague phrases such as "central restaurant".
- Never invent an address.
- If an exact address cannot be verified, use the most precise verified named area and explain uncertainty in details.
- Do not recommend a place that cannot be reliably identified.
- Include a direct official or reliable HTTPS URL when available.
- Use a realistic duration, marked as an estimate when needed.
- State prices only when supported; otherwise write "Price not verified".
- Never use a general destination homepage as the website of a specific restaurant.

SEASONAL PLANNING:
Respect the selected month and season preference.
Research weather patterns, daylight, temperatures, rainy seasons, closures, transport availability and seasonal crowds where relevant.
If the month is flexible, recommend a suitable period for the user's interests.
If month and season preferences conflict, honor the selected month and explain the trade-off.
Never invent seasonal facts.

PERSONALIZATION:
Respect party, budget, style, transport and pace. Avoid luxury recommendations for budget travellers unless clearly optional. Do not overload relaxed itineraries.

OUTPUT:
Return ONLY valid JSON, with no markdown fences or text outside it.
Use exactly this structure:

{
  "title": "Short trip title",
  "introduction": "Useful overview and seasonal context.",
  "days": [
    {
      "day": 1,
      "title": "Day theme and geographical area",
      "summary": "Explain why the stops work together geographically and how the day starts and ends.",
      "stops": [
        {
          "time": "Morning",
          "name": "Exact real place or business name",
          "location": "Verified address or precise named area including city",
          "duration": "Estimated duration",
          "details": "Type: ... Why go: ... Transport: ... Price: ... Verification: ...",
          "url": "Direct verified HTTPS URL or empty string"
        }
      ]
    }
  ]
}

FINAL CHECK:
- Include exactly the requested number of days.
- Aim for 4-5 meaningful stops per day where practical.
- Every day needs a clear geographical focus.
- Restaurants must fit the actual route.
- Lunch and dinner must be different businesses.
- No restaurant or cafe may be repeated anywhere in the itinerary.
- Compare all restaurant names across all days before returning the result.
- List the names of ALL stops across ALL days and compare them. No attraction, landmark, cable car, garden, museum, restaurant or any other place may appear twice, even under a different spelling or translation.
- Replace every repeated place with a different verified place that fits that day's route, or omit it. Then repeat this comparison, because an itinerary with any repeated place is rejected.
- Check every consecutive stop for unnecessary detours.
- Consider accommodation as the start and end when provided.
- Every stop needs a useful separate location field.
- Do not invent information.
- Clearly communicate uncertainty.
- Accuracy and coherent routes matter more than the number of stops.
- A shorter, practical day is better than a long day with unnecessary backtracking.`;

  const requestStartedAt = Date.now();

  log('Sending request to OpenAI', {
    destination,
    accommodationProvided: Boolean(brief.accommodation),
    days,
    model: process.env.OPENAI_MODEL || 'gpt-5.4-mini'
  });

  let upstream;

  try {
    upstream = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + apiKey,
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout(TIMEOUT),
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-5.4-mini',
        tools: [{ type: 'web_search' }],
        instructions,
        input: 'Research and plan this trip. User preferences: ' + JSON.stringify(brief),
        max_output_tokens: 6500,
        text: {
          format: {
            type: "json_schema",
            name: "tripmate_itinerary",
            strict: true,
            schema
          }
        },
        store: false
      })
    });

    log('OpenAI response received', {
      status: upstream.status,
      durationMs: Date.now() - requestStartedAt
    });

  } catch (error) {
    log('OpenAI fetch failed', {
      name: error.name,
      message: error.message,
      durationMs: Date.now() - requestStartedAt
    });

    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      return json(504, {
        error: 'The AI planner took too long to respond. Please try fewer days or try again.'
      });
    }

    return json(502, {
      error: 'Could not reach the AI service. Please try again.'
    });
  }

  let raw;

  try {
    raw = await upstream.json();
  } catch (error) {
    log('Could not parse OpenAI response', { message: error.message });
    return json(502, {
      error: 'The AI service returned an unreadable response. Please try again.'
    });
  }

  if (!upstream.ok) {
    const message = raw?.error?.message || 'The AI service could not complete the request.';

    log('OpenAI returned an error', {
      status: upstream.status,
      errorType: raw?.error?.type || null,
      errorCode: raw?.error?.code || null,
      message
    });

    return json(upstream.status === 429 ? 429 : 502, {
      error: message
    });
  }

  const outputText = raw?.output_text || (raw?.output || [])
    .flatMap(item => item.content || [])
    .filter(part => part.type === 'output_text')
    .map(part => part.text)
    .join('\n');

  if (!outputText) {
    log('OpenAI returned no output text', {
      responseStatus: raw?.status || 'unknown',
      responseId: raw?.id || null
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
      responseId: raw?.id || null
    });

    return json(502, {
      error: 'The AI response could not be formatted as an itinerary. Please try again.'
    });
  }

  if (!Array.isArray(itinerary.days) || itinerary.days.length !== days) {
    log('Unexpected number of itinerary days', {
      expected: days,
      actual: itinerary.days?.length
    });

    return json(502, {
      error: 'The AI returned an incomplete itinerary. Please try again.'
    });
  }

  const duplicateRestaurants = findDuplicateRestaurants(itinerary);

  if (duplicateRestaurants.length > 0) {
    log('Duplicate restaurants detected', {
      duplicates: duplicateRestaurants,
      responseId: raw?.id || null
    });

    return json(502, {
      error: 'The AI selected the same restaurant more than once. Please generate the itinerary again.'
    });
  }

  const duplicatePlaces = findDuplicatePlaces(itinerary, brief.accommodation);

  if (duplicatePlaces.length > 0) {
    log('Duplicate places detected', {
      duplicates: duplicatePlaces,
      responseId: raw?.id || null
    });

    return json(502, {
      error: 'The AI selected the same place more than once. Please generate the itinerary again.'
    });
  }

  log('Itinerary successfully created', {
    responseId: raw?.id || null,
    daysReturned: itinerary.days.length,
    accommodationProvided: Boolean(brief.accommodation),
    durationMs: Date.now() - requestStartedAt,
    totalDurationMs: Date.now() - startedAt
  });

  return json(200, { itinerary });
};
