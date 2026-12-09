const form = document.querySelector('#trip-form');
const statusBox = document.querySelector('#status');
const button = form.querySelector('button[type="submit"]');
const results = document.querySelector('#results');
const resultContent = document.querySelector('#result-content');
const resultTitle = document.querySelector('#result-title');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form).entries());
  button.disabled = true;
  button.querySelector('.button-label').textContent = 'Creating your trip…';
  statusBox.textContent = 'TRIPMATE is researching ideas and shaping your itinerary. This can take a little while.';
  try {
    const response = await fetch('/.netlify/functions/plan', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    const text = await response.text();
    let payload;
    try { payload = JSON.parse(text); } catch {
      throw new Error(`The AI planner returned an unexpected response (HTTP ${response.status}). Please try again in a moment.`);
    }
    if (!response.ok) throw new Error(payload.error || 'Something went wrong. Please try again.');
    renderItinerary(payload.itinerary, data.destination);
    results.hidden = false;
    results.scrollIntoView({ behavior: 'smooth', block: 'start' });
    statusBox.textContent = '';
  } catch (error) {
    statusBox.textContent = error.message.includes('Failed to fetch')
      ? 'The AI planner is not connected yet. Deploy the Netlify function and add your API key to Netlify environment variables.'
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
    const intro = document.createElement('article'); intro.className = 'day-card';
    const p = document.createElement('p'); p.textContent = plan.introduction; intro.append(p); resultContent.append(intro);
  }
  (plan.days || []).forEach(day => {
    const card = document.createElement('article'); card.className = 'day-card';
    const heading = document.createElement('h3'); heading.textContent = `Day ${day.day}: ${day.title || 'Explore'}`; card.append(heading);
    if (day.summary) { const p = document.createElement('p'); p.textContent = day.summary; card.append(p); }
    (day.stops || []).forEach(stop => {
      const item = document.createElement('div'); item.className = 'stop';
      const name = document.createElement('b'); name.textContent = stop.name || 'Suggested stop'; item.append(name);
      if (stop.time || stop.duration || stop.details) {
        const small = document.createElement('small'); small.textContent = [stop.time, stop.duration, stop.details].filter(Boolean).join(' · '); item.append(small);
      }
      if (stop.url && /^https:\/\//i.test(stop.url)) { const a = document.createElement('a'); a.href = stop.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Open reference ↗'; a.className = 'reference-link'; item.append(a); }
      card.append(item);
    });
    resultContent.append(card);
  });
  if (!plan.days || !plan.days.length) { const p = document.createElement('p'); p.textContent = 'The response did not contain a day-by-day plan. Please try again.'; resultContent.append(p); }
}

document.querySelector('#new-trip').addEventListener('click', () => {
  results.hidden = true;
  document.querySelector('#planner').scrollIntoView({ behavior: 'smooth' });
});
