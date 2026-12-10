const MAPBOX_ACCESS_TOKEN = "pk.eyJ1IjoiYWRhbXJ1amRlciIsImEiOiJjbXhoemdydGIwM3o4MzBzYWIwdTF3bnRrIn0.pTcqJ9SGR99siVFKEvZ8JQ";
const form = document.querySelector('#trip-form');
const statusBox = document.querySelector('#status');
const button = form.querySelector('button[type="submit"]');
const results = document.querySelector('#results');
const resultContent = document.querySelector('#result-content');
const resultTitle = document.querySelector('#result-title');

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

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

async function waitForTrip(jobId, destination) {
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
      statusBox.textContent = 'Your trip is in the queue. TRIPMATE will start researching shortly…';
    } else if (payload.status === 'processing') {
      statusBox.textContent = 'TRIPMATE is researching destinations, activities and restaurants. Please wait…';
    }
  }

  throw new Error('This is taking longer than expected. Please try again.');
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const data = Object.fromEntries(new FormData(form).entries());

  button.disabled = true;
  button.querySelector('.button-label').textContent = 'Creating your trip…';
  statusBox.textContent = 'Starting your TRIPMATE journey…';
  results.hidden = true;

  try {
    const jobId = await createTrip(data);
    const itinerary = await waitForTrip(jobId, data.destination);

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
    p.textContent = 'The response did not contain a day-by-day plan. Please try again.';
    resultContent.append(p);
  }
}

document.querySelector('#new-trip').addEventListener('click', () => {
  results.hidden = true;
  document.querySelector('#planner').scrollIntoView({
    behavior: 'smooth'
  });
});
function addMapToTrip(plan) {
  const mapSection = document.createElement('section');
  mapSection.className = 'day-card trip-map-section';

  const heading = document.createElement('h3');
  heading.textContent = 'Explore your trip on the map';
  mapSection.appendChild(heading);

  const map = document.createElement('div');
  map.id = 'trip-map';
  map.style.width = '100%';
  map.style.height = '420px';
  map.style.borderRadius = '12px';
  mapSection.appendChild(map);

  resultContent.prepend(mapSection);

  if (!window.mapboxgl) {
    const script = document.createElement('script');
    script.src = 'https://api.mapbox.com/mapbox-gl-js/v3.9.4/mapbox-gl.js';
    script.onload = () => {
      mapboxgl.accessToken = MAPBOX_ACCESS_TOKEN;
      const tripMap = new mapboxgl.Map({
        container: 'trip-map',
        style: 'mapbox://styles/mapbox/streets-v12',
        center: [14.4378, 50.0755],
        zoom: 10
      });
    };
    document.head.appendChild(script);
  }
}
