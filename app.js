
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

      if (stop.time || stop.duration || stop.details) {
        const small = document.createElement('small');
        small.textContent = [stop.time, stop.duration, stop.details]
          .filter(Boolean).join(' · ');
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
  url.searchParams.set('limit', '1');
  url.searchParams.set('language', 'en');

  Object.entries(extraParams).forEach(([key, value]) => {
    if (value) url.searchParams.set(key, value);
  });

  const response = await fetch(url);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Mapbox HTTP ${response.status}: ${errorText.slice(0, 180)}`
    );
  }

  return response.json();
}

async function getDestinationBounds(destination) {
  const data = await searchMapbox(destination, {
    types: 'place,locality,region,district'
  });

  const feature = data.features?.[0];

  if (!feature) {
    throw new Error('Destination could not be found: ' + destination);
  }

  const coordinates = feature.geometry?.coordinates;

  if (!coordinates || coordinates.length !== 2) {
    throw new Error('Destination coordinates are missing.');
  }

  let bbox = feature.properties?.bbox || feature.bbox;

  if (!bbox || bbox.length !== 4) {
    const longitude = coordinates[0];
    const latitude = coordinates[1];

    bbox = [
      longitude - 0.25,
      latitude - 0.20,
      longitude + 0.25,
      latitude + 0.20
    ];
  }

  return {
    bbox: bbox.join(','),
    center: coordinates
  };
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

  resultContent.prepend(section);

  if (!window.mapboxgl) {
    message.textContent = 'Mapbox could not be loaded. Please try again later.';
    return;
  }

  mapboxgl.accessToken = MAPBOX_ACCESS_TOKEN;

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

      const destinationData = await getDestinationBounds(destination);
      const destinationBounds = destinationData.bbox;

      map.setCenter(destinationData.center);
      map.setZoom(11);

      const stops = (plan.days || []).flatMap(day =>
        (day.stops || []).map(stop => ({
          ...stop,
          day: day.day
        }))
      ).filter(stop => stop.name).slice(0, 12);

      const bounds = new mapboxgl.LngLatBounds();
      let found = 0;
      const searchErrors = [];

      message.textContent = 'Finding itinerary stops inside your destination…';

      for (const stop of stops) {
        try {
          const data = await searchMapbox(stop.name, {
            bbox: destinationBounds,
            types: 'poi,address,place,locality'
          });

          const feature = data.features?.[0];
          const coordinates = feature?.geometry?.coordinates;

          if (!coordinates || coordinates.length !== 2) {
            searchErrors.push('No local match for: ' + stop.name);
            continue;
          }

          const popup = document.createElement('div');

          const title = document.createElement('strong');
          title.textContent = stop.name;

          const dayLabel = document.createElement('p');
          dayLabel.textContent = `Day ${stop.day} · ${stop.time || ''}`;

          popup.append(title, dayLabel);

          new mapboxgl.Marker()
            .setLngLat(coordinates)
            .setPopup(
              new mapboxgl.Popup({ offset: 25 }).setDOMContent(popup)
            )
            .addTo(map);

          bounds.extend(coordinates);
          found++;

        } catch (error) {
          console.warn('Could not locate:', stop.name, error);
          searchErrors.push(error.message || 'Unknown search error');
        }
      }

      if (found > 0) {
        map.fitBounds(bounds, {
          padding: 60,
          maxZoom: 14
        });

        message.textContent = `${found} places shown on the map.`;
      } else {
        message.textContent = searchErrors[0]
          ? 'Map search error — ' + searchErrors[0]
          : 'No matching places were found inside this destination.';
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
