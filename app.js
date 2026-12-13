
const MAPBOX_ACCESS_TOKEN = "pk.eyJ1IjoiYWRhbXJ1amRlciIsImEiOiJjbXhoemdydGIwM3o4MzBzYWIwdTF3bnRrIn0.pTcqJ9SGR99siVFKEvZ8JQ";

const form = document.querySelector('#trip-form');
const statusBox = document.querySelector('#status');
const button = form.querySelector('button[type="submit"]');
const results = document.querySelector('#results');
const resultContent = document.querySelector('#result-content');
const resultTitle = document.querySelector('#result-title');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function readJson(response) {
  const text = await response.text();

  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Unexpected server response (HTTP ${response.status}).`);
  }
}

async function createTrip(data) {
  const response = await fetch('/.netlify/functions/start-trip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });

  const payload = await readJson(response);

  if (!response.ok) {
    throw new Error(payload.error || 'Could not start your trip.');
  }

  if (!payload.jobId) {
    throw new Error('The server did not return a trip ID.');
  }

  return payload.jobId;
}

async function waitForTrip(jobId) {
  const maxWait = 10 * 60 * 1000;
  const startedAt = Date.now();

  while (Date.now() - startedAt < maxWait) {
    await sleep(3000);

    const response = await fetch(
      `/.netlify/functions/get-trip-status?jobId=${encodeURIComponent(jobId)}`
    );

    const payload = await readJson(response);

    if (!response.ok) {
      throw new Error(payload.error || 'Could not check trip status.');
    }

    if (payload.status === 'completed') {
      if (!payload.itinerary) {
        throw new Error('The trip was completed, but no itinerary was returned.');
      }

      return payload.itinerary;
    }

    if (payload.status === 'failed') {
      throw new Error(payload.error || 'The itinerary could not be generated.');
    }

    if (payload.status === 'queued') {
      statusBox.textContent =
        'Your trip is in the queue. TRIPMATE will start researching shortly…';
    } else if (payload.status === 'processing') {
      statusBox.textContent =
        'TRIPMATE is researching destinations, activities and restaurants. Please wait…';
    }
  }

  throw new Error('This is taking longer than expected. Please try again.');
}

form.addEventListener('submit', async event => {
  event.preventDefault();

  const data = Object.fromEntries(new FormData(form).entries());

  button.disabled = true;
  button.querySelector('.button-label').textContent = 'Creating your trip…';
  statusBox.textContent = 'Starting your TRIPMATE journey…';
  results.hidden = true;

  try {
    const jobId = await createTrip(data);
    const itinerary = await waitForTrip(jobId);

    renderItinerary(itinerary, data.destination);

    results.hidden = false;
    results.scrollIntoView({ behavior: 'smooth', block: 'start' });
    statusBox.textContent = '';

  } catch (error) {
    console.error('[TRIPMATE] Trip creation failed:', error);

    statusBox.textContent = error.message.includes('Failed to fetch')
      ? 'Could not connect to TRIPMATE. Please check your connection and try again.'
      : error.message;

  } finally {
    button.disabled = false;
    button.querySelector('.button-label').textContent = 'Create my itinerary';
  }
});

function renderItinerary(plan, destination) {
  resultTitle.textContent = plan.title || `Your ${destination} escape`;
  resultContent.replaceChildren();

  if (plan.introduction) {
    const intro = document.createElement('article');
    intro.className = 'day-card';

    const p = document.createElement('p');
    p.textContent = plan.introduction;

    intro.append(p);
    resultContent.append(intro);
  }

  (plan.days || []).forEach(day => {
    const card = document.createElement('article');
    card.className = 'day-card';

    const heading = document.createElement('h3');
    heading.textContent = `Day ${day.day}: ${day.title || 'Explore'}`;
    card.append(heading);

    if (day.summary) {
      const p = document.createElement('p');
      p.textContent = day.summary;
      card.append(p);
    }

    (day.stops || []).forEach(stop => {
      const item = document.createElement('div');
      item.className = 'stop';

      const name = document.createElement('b');
      name.textContent = stop.name || 'Suggested stop';
      item.append(name);

      if (stop.location) {
        const location = document.createElement('small');
        location.textContent = stop.location;
        item.append(location);
      }

      if (stop.time || stop.duration || stop.details) {
        const small = document.createElement('small');

        small.textContent = [
          stop.time,
          stop.duration,
          stop.details
        ].filter(Boolean).join(' · ');

        item.append(small);
      }

      if (stop.url && /^https:\/\//i.test(stop.url)) {
        const a = document.createElement('a');

        a.href = stop.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = 'Open reference ↗';
        a.className = 'reference-link';

        item.append(a);
      }

      card.append(item);
    });

    resultContent.append(card);
  });

  if (!plan.days || !plan.days.length) {
    const p = document.createElement('p');

    p.textContent =
      'The response did not contain a day-by-day plan. Please try again.';

    resultContent.append(p);
  }

  addMapToTrip(plan, destination);
}

async function searchMapbox(query, extraParams = {}) {
  const url = new URL(
    'https://api.mapbox.com/search/searchbox/v1/forward'
  );

  url.searchParams.set('q', query);
  url.searchParams.set('access_token', MAPBOX_ACCESS_TOKEN);
  url.searchParams.set('limit', '10');
  url.searchParams.set('language', 'en');

  Object.entries(extraParams).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  });

  const response = await fetch(url);

  if (!response.ok) {
    const errorText = await response.text();

    throw new Error(
      `Mapbox search HTTP ${response.status}: ${errorText.slice(0, 180)}`
    );
  }

  return response.json();
}

function distanceInKm(pointA, pointB) {
  const toRadians = value => value * Math.PI / 180;
  const earthRadius = 6371;

  const lat1 = toRadians(pointA[1]);
  const lat2 = toRadians(pointB[1]);
  const deltaLat = toRadians(pointB[1] - pointA[1]);
  const deltaLon = toRadians(pointB[0] - pointA[0]);

  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) *
    Math.sin(deltaLon / 2) ** 2;

  return earthRadius * 2 * Math.atan2(
    Math.sqrt(a),
    Math.sqrt(1 - a)
  );
}

async function getDestinationInfo(destination) {
  const data = await searchMapbox(destination, {
    types: 'place,locality,region,district'
  });

  const feature = data.features?.[0];

  if (!feature) {
    throw new Error('Destination could not be found: ' + destination);
  }

  const center = feature.geometry?.coordinates;
  const bbox = feature.properties?.bbox || feature.bbox;

  if (!center || center.length !== 2) {
    throw new Error('Destination coordinates are missing.');
  }

  let searchBounds;

  if (bbox && bbox.length === 4) {
    searchBounds = bbox;
  } else {
    searchBounds = [
      center[0] - 0.20,
      center[1] - 0.15,
      center[0] + 0.20,
      center[1] + 0.15
    ];
  }

  const diagonal = distanceInKm(
    [searchBounds[0], searchBounds[1]],
    [searchBounds[2], searchBounds[3]]
  );

  const maxDistanceKm = Math.max(
    8,
    Math.min(30, diagonal * 0.28)
  );

  return {
    center,
    bbox: searchBounds.join(','),
    maxDistanceKm
  };
}

function normalizePlaceName(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getPlaceNameVariants(name) {
  const original = String(name || '').trim();
  const variants = [original];

  const simplified = original
    .replace(/\b(area|streets|street walk|riverfront walk)\b/gi, '')
    .replace(/\bwalk near\b.*$/i, '')
    .replace(/\band castle courtyards\b/gi, '')
    .replace(/\band lesser town streets\b/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,–-]+|[\s,–-]+$/g, '')
    .trim();

  if (simplified && simplified !== original) {
    variants.push(simplified);
  }

  const beforeAnd = simplified.split(/\s+and\s+/i)[0]?.trim();

  if (beforeAnd && beforeAnd !== simplified) {
    variants.push(beforeAnd);
  }

  return [...new Set(variants.filter(Boolean))];
}

function scoreNameMatch(candidateName, variants) {
  const candidate = normalizePlaceName(candidateName);

  if (!candidate) return 0;

  let bestScore = 0;

  for (const variant of variants) {
    const requested = normalizePlaceName(variant);

    if (!requested) continue;

    if (candidate === requested) {
      bestScore = Math.max(bestScore, 1);
      continue;
    }

    if (candidate.includes(requested) || requested.includes(candidate)) {
      bestScore = Math.max(bestScore, 0.9);
      continue;
    }

    const words = requested.split(' ').filter(word => word.length > 2);
    if (!words.length) continue;

    const matches = words.filter(word => candidate.includes(word)).length;
    bestScore = Math.max(bestScore, matches / words.length);
  }

  return bestScore;
}

function scoreLocationMatch(candidateAddress, requestedLocation) {
  const address = normalizePlaceName(candidateAddress);
  const location = normalizePlaceName(requestedLocation);

  if (!address || !location) return 0;

  if (address.includes(location)) return 1;

  const ignored = new Set([
    'prague', 'praha', 'czech', 'republic',
    'czechia', 'street', 'st'
  ]);

  const words = location
    .split(' ')
    .filter(word => word.length > 2 && !ignored.has(word));

  if (!words.length) return 0;

  const matches = words.filter(word => address.includes(word)).length;

  return matches / words.length;
}

async function findBestStop(stop, destinationInfo, destination) {
  const stopName = String(stop.name || '').trim();
  const stopLocation = String(stop.location || '').trim();

  if (!stopName || !stopLocation) {
    console.warn(
      '[TRIPMATE MAP] Skipping stop without a specific location:',
      stopName
    );
    return null;
  }

  const nameVariants = getPlaceNameVariants(stopName);
  const queries = [];

  for (const variant of nameVariants) {
    queries.push(`${variant}, ${stopLocation}, ${destination}`);
    queries.push(`${variant}, ${destination}`);
  }

  queries.push(`${stopLocation}, ${destination}`);

  const uniqueQueries = [...new Set(queries)];
  const allCandidates = new Map();

  for (const query of uniqueQueries) {
    try {
      const data = await searchMapbox(query, {
        bbox: destinationInfo.bbox,
        proximity: destinationInfo.center.join(','),
        types: 'poi,address,neighborhood,locality'
      });

      for (const feature of data.features || []) {
        const coordinates = feature.geometry?.coordinates;

        if (!coordinates || coordinates.length !== 2) continue;

        const properties = feature.properties || {};
        const candidateName =
          properties.name || properties.name_preferred || '';

        const candidateAddress =
          properties.full_address ||
          properties.place_formatted ||
          '';

        const distance = distanceInKm(
          destinationInfo.center,
          coordinates
        );

        if (distance > destinationInfo.maxDistanceKm) continue;

        const nameScore = scoreNameMatch(
          candidateName,
          nameVariants
        );

        const locationScore = scoreLocationMatch(
          candidateAddress,
          stopLocation
        );

        if (nameScore < 0.5) continue;

        const proximityScore = Math.max(
          0,
          1 - distance / destinationInfo.maxDistanceKm
        );

        const totalScore =
          nameScore * 0.65 +
          locationScore * 0.25 +
          proximityScore * 0.10;

        const key = coordinates.join(',');

        const candidate = {
          feature,
          coordinates,
          candidateName,
          candidateAddress,
          distance,
          nameScore,
          locationScore,
          totalScore
        };

        const previous = allCandidates.get(key);

        if (!previous || candidate.totalScore > previous.totalScore) {
          allCandidates.set(key, candidate);
        }
      }

    } catch (error) {
      console.warn(
        '[TRIPMATE MAP] Search attempt failed:',
        query,
        error.message
      );
    }
  }

  const candidates = [...allCandidates.values()];

  if (!candidates.length) {
    console.warn(
      '[TRIPMATE MAP] No confident match:',
      stopName,
      stopLocation
    );
    return null;
  }

  candidates.sort((a, b) => b.totalScore - a.totalScore);

  const best = candidates[0];
  const second = candidates[1];

  if (best.nameScore < 0.6) {
    console.warn(
      '[TRIPMATE MAP] Name match too weak:',
      stopName,
      best
    );
    return null;
  }

  if (
    second &&
    best.totalScore - second.totalScore < 0.035 &&
    best.nameScore < 0.95
  ) {
    console.warn(
      '[TRIPMATE MAP] Search result is ambiguous:',
      stopName,
      candidates.slice(0, 2)
    );
    return null;
  }

  return best;
}

async function getWalkingRoute(coordinates) {
  if (coordinates.length < 2) {
    return null;
  }

  if (coordinates.length > 25) {
    throw new Error('A walking route can contain at most 25 stops.');
  }

  const coordinateString = coordinates
    .map(point => `${point[0]},${point[1]}`)
    .join(';');

  const url = new URL(
    `https://api.mapbox.com/directions/v5/mapbox/walking/${coordinateString}`
  );

  url.searchParams.set('access_token', MAPBOX_ACCESS_TOKEN);
  url.searchParams.set('geometries', 'geojson');
  url.searchParams.set('overview', 'full');
  url.searchParams.set('steps', 'false');

  const response = await fetch(url);
  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.message || `Walking directions HTTP ${response.status}`
    );
  }

  if (data.code !== 'Ok' || !data.routes?.length) {
    throw new Error(
      data.message || data.code || 'No walking route was found.'
    );
  }

  return data.routes[0];
}

function formatDistance(meters) {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} km`;
  }

  return `${Math.round(meters)} m`;
}

function formatDuration(seconds) {
  const minutes = Math.round(seconds / 60);

  if (minutes < 60) {
    return `${minutes} min`;
  }

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  return remainingMinutes
    ? `${hours} h ${remainingMinutes} min`
    : `${hours} h`;
}

async function addMapToTrip(plan, destination) {
  const section = document.createElement('section');
  section.className = 'day-card trip-map-section';

  const heading = document.createElement('h3');
  heading.textContent = 'Explore your trip on the map';
  section.append(heading);

  const mapElement = document.createElement('div');
  mapElement.id = 'trip-map';
  mapElement.style.width = '100%';
  mapElement.style.height = '420px';
  mapElement.style.borderRadius = '12px';
  section.append(mapElement);

  const message = document.createElement('p');
  message.textContent = 'Finding your places on the map…';
  section.append(message);

  const legend = document.createElement('div');
  legend.style.display = 'flex';
  legend.style.flexWrap = 'wrap';
  legend.style.gap = '16px';
  legend.style.marginTop = '14px';
  section.append(legend);

  const routeSummary = document.createElement('div');
  routeSummary.style.display = 'flex';
  routeSummary.style.flexWrap = 'wrap';
  routeSummary.style.gap = '12px';
  routeSummary.style.marginTop = '12px';
  section.append(routeSummary);

  resultContent.prepend(section);

  if (!window.mapboxgl) {
    message.textContent =
      'Mapbox could not be loaded. Please try again later.';
    return;
  }

  mapboxgl.accessToken = MAPBOX_ACCESS_TOKEN;

  const dayColors = [
    '#2878E5',
    '#F28C28',
    '#20A477',
    '#9256D8',
    '#D94F70',
    '#13A6B8',
    '#B58B22'
  ];

  const map = new mapboxgl.Map({
    container: 'trip-map',
    style: 'mapbox://styles/mapbox/streets-v12',
    center: [0, 20],
    zoom: 1.5
  });

  map.addControl(new mapboxgl.NavigationControl());

  map.on('load', async () => {
    try {
      message.textContent = 'Locating destination…';

      const destinationInfo = await getDestinationInfo(destination);

      map.setCenter(destinationInfo.center);
      map.setZoom(11);

      const bounds = new mapboxgl.LngLatBounds();

      let totalFound = 0;
      let totalRoutes = 0;
      let totalSkipped = 0;

      const missingNames = [];

      for (
        let dayIndex = 0;
        dayIndex < (plan.days || []).length;
        dayIndex++
      ) {
        const day = plan.days[dayIndex];
        const color = dayColors[dayIndex % dayColors.length];
        const dayStops = day.stops || [];

        const legendItem = document.createElement('span');
        legendItem.style.display = 'inline-flex';
        legendItem.style.alignItems = 'center';
        legendItem.style.gap = '6px';

        const dot = document.createElement('span');
        dot.style.width = '11px';
        dot.style.height = '11px';
        dot.style.borderRadius = '50%';
        dot.style.backgroundColor = color;

        const label = document.createElement('span');
        label.textContent = `Day ${day.day}`;

        legendItem.append(dot, label);
        legend.append(legendItem);

        const locatedStops = [];

        message.textContent = `Finding places for day ${day.day}…`;

        for (const stop of dayStops) {
          if (!stop.name) {
            totalSkipped++;
            missingNames.push(`Day ${day.day}: unnamed stop`);
            continue;
          }

          try {
            const candidate = await findBestStop(
              stop,
              destinationInfo,
              destination
            );

            if (!candidate) {
              totalSkipped++;
              missingNames.push(`Day ${day.day}: ${stop.name}`);
              continue;
            }

            locatedStops.push({
              stop,
              coordinates: candidate.coordinates,
              displayAddress: candidate.candidateAddress
            });

          } catch (error) {
            totalSkipped++;
            missingNames.push(`Day ${day.day}: ${stop.name}`);

            console.warn(
              '[TRIPMATE MAP] Could not locate:',
              stop.name,
              error
            );
          }
        }

        locatedStops.forEach((item, stopIndex) => {
          const popupContent = document.createElement('div');

          const title = document.createElement('strong');
          title.textContent = item.stop.name;

          const locationText = document.createElement('p');
          locationText.textContent =
            item.stop.location || item.displayAddress || '';

          const dayText = document.createElement('p');
          dayText.textContent = `Day ${day.day}`;

          const timeText = document.createElement('p');
          timeText.textContent =
            item.stop.time || `Stop ${stopIndex + 1}`;

          const orderText = document.createElement('p');
          orderText.textContent =
            `Matched stop ${stopIndex + 1} of ${locatedStops.length}`;

          popupContent.append(
            title,
            locationText,
            dayText,
            timeText,
            orderText
          );

          
          new mapboxgl.Marker({ color })
            .setLngLat(item.coordinates)
            .setPopup(
              new mapboxgl.Popup({ offset: 25 })
                .setDOMContent(popupContent)
            )
            .addTo(map);

          bounds.extend(item.coordinates);
          totalFound++;
        });

        if (
          dayStops.length >= 2 &&
          locatedStops.length === dayStops.length
        ) {
          message.textContent =
            `Calculating complete walking route for day ${day.day}…`;

          try {
            const route = await getWalkingRoute(
              locatedStops.map(item => item.coordinates)
            );

            const sourceId = `walking-route-${dayIndex}`;
            const layerId = `walking-route-line-${dayIndex}`;

            map.addSource(sourceId, {
              type: 'geojson',
              data: {
                type: 'Feature',
                properties: {
                  day: day.day
                },
                geometry: route.geometry
              }
            });

            map.addLayer({
              id: layerId,
              type: 'line',
              source: sourceId,
              layout: {
                'line-join': 'round',
                'line-cap': 'round'
              },
              paint: {
                'line-color': color,
                'line-width': 5,
                'line-opacity': 0.9
              }
            });

            const summary = document.createElement('span');

            summary.textContent =
              `Day ${day.day}: ${formatDistance(route.distance)} · ${formatDuration(route.duration)}`;

            summary.style.fontSize = '13px';
            summary.style.padding = '7px 10px';
            summary.style.borderRadius = '8px';
            summary.style.background = '#f1f3f7';

            routeSummary.append(summary);
            totalRoutes++;

          } catch (error) {
            console.warn(
              `Walking route failed for day ${day.day}:`,
              error
            );

            const warning = document.createElement('span');

            warning.textContent =
              `Day ${day.day}: walking route unavailable`;

            warning.style.fontSize = '13px';
            warning.style.color = '#a15c00';

            routeSummary.append(warning);
          }

        } else {
          const note = document.createElement('span');

          note.textContent = locatedStops.length !== dayStops.length
            ? `Day ${day.day}: incomplete map matches — full route not drawn`
            : `Day ${day.day}: not enough stops for a route`;

          note.style.fontSize = '13px';
          note.style.color = '#a15c00';

          routeSummary.append(note);
        }
      }

      if (totalFound > 0) {
        map.fitBounds(bounds, {
          padding: 65,
          maxZoom: 14
        });
      }

      if (totalSkipped === 0) {
        message.textContent =
          `${totalFound} of ${totalFound} stops matched. ${totalRoutes} complete walking routes calculated.`;
      } else {
        message.textContent =
          `${totalFound} stops matched. ${totalSkipped} could not be matched confidently. ${totalRoutes} complete walking routes calculated.`;

        const missingList = document.createElement('details');
        missingList.style.marginTop = '10px';

        const summary = document.createElement('summary');
        summary.textContent = 'See stops not matched on the map';

        const list = document.createElement('ul');

        missingNames.forEach(name => {
          const item = document.createElement('li');
          item.textContent = name;
          list.append(item);
        });

        missingList.append(summary, list);
        section.append(missingList);
      }

      if (totalFound === 0) {
        message.textContent =
          'No places could be confidently matched to the destination.';
      }

    } catch (error) {
      console.error('[TRIPMATE MAP]', error);
      message.textContent = error.message;
    }
  });
}

document.querySelector('#new-trip').addEventListener('click', () => {
  results.hidden = true;

  document.querySelector('#planner').scrollIntoView({
    behavior: 'smooth'
  });
});
