// TRIPMATE — Google Maps display + Google Routes API summaries.
// Mapbox Searchbox is retained for destination/place matching so existing POI matching is not lost.
const MAPBOX_ACCESS_TOKEN =
  "pk.eyJ1IjoiYWRhbXJ1amRlciIsImEiOiJjbXhoemdydGIwM3o4MzBzYWIwdTF3bnRrIn0.pTcqJ9SGR99siVFKEvZ8JQ";

const form = document.querySelector("#trip-form");
const statusBox = document.querySelector("#status");
const button = form.querySelector('button[type="submit"]');
const results = document.querySelector("#results");
const resultContent = document.querySelector("#result-content");
const resultTitle = document.querySelector("#result-title");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function readJson(response) {
  const raw = await response.text();
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`Unexpected server response (HTTP ${response.status}).`);
  }
}

async function createTrip(data) {
  const response = await fetch("/.netlify/functions/start-trip", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const payload = await readJson(response);
  if (!response.ok)
    throw new Error(payload.error || "Could not start your trip.");
  if (!payload.jobId) throw new Error("The server did not return a trip ID.");
  return payload.jobId;
}

async function waitForTrip(jobId) {
  const started = Date.now();
  while (Date.now() - started < 10 * 60 * 1000) {
    await sleep(3000);
    const response = await fetch(
      `/.netlify/functions/get-trip-status?jobId=${encodeURIComponent(jobId)}`
    );
    const payload = await readJson(response);
    if (!response.ok)
      throw new Error(payload.error || "Could not check trip status.");
    if (payload.status === "completed") {
      if (!payload.itinerary)
        throw new Error(
          "The trip was completed, but no itinerary was returned."
        );
      return payload.itinerary;
    }
    if (payload.status === "failed")
      throw new Error(payload.error || "The itinerary could not be generated.");
    statusBox.textContent =
      payload.status === "queued"
        ? "Your trip is in the queue. TRIPMATE will start researching shortly…"
        : "TRIPMATE is researching destinations, activities and restaurants. Please wait…";
  }
  throw new Error("This is taking longer than expected. Please try again.");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form).entries());
  button.disabled = true;
  button.querySelector(".button-label").textContent = "Creating your trip…";
  statusBox.textContent = "Starting your TRIPMATE journey…";
  results.hidden = true;
  try {
    const jobId = await createTrip(data);
    const itinerary = await waitForTrip(jobId);
    renderItinerary(itinerary, data.destination, data.transport);
    results.hidden = false;
    results.scrollIntoView({ behavior: "smooth", block: "start" });
    statusBox.textContent = "";
  } catch (error) {
    console.error("[TRIPMATE] Trip creation failed:", error);
    statusBox.textContent = error.message.includes("Failed to fetch")
      ? "Could not connect to TRIPMATE. Please check your connection and try again."
      : error.message;
  } finally {
    button.disabled = false;
    button.querySelector(".button-label").textContent = "Create my itinerary";
  }
});

function renderItinerary(plan, destination, transport) {
  resultTitle.textContent = plan.title || `Your ${destination} escape`;
  resultContent.replaceChildren();

  if (plan.introduction) {
    const intro = document.createElement("article");
    intro.className = "day-card";
    const p = document.createElement("p");
    p.textContent = plan.introduction;
    intro.append(p);
    resultContent.append(intro);
  }

  (plan.days || []).forEach((day) => {
    const card = document.createElement("article");
    card.className = "day-card";
    const heading = document.createElement("h3");
    heading.textContent = `Day ${day.day}: ${day.title || "Explore"}`;
    card.append(heading);
    if (day.summary) {
      const p = document.createElement("p");
      p.textContent = day.summary;
      card.append(p);
    }
    (day.stops || []).forEach((stop) => {
      const item = document.createElement("div");
      item.className = "stop";
      const name = document.createElement("b");
      name.textContent = stop.name || "Suggested stop";
      item.append(name);
      if (stop.location) {
        const loc = document.createElement("small");
        loc.textContent = stop.location;
        item.append(loc);
      }
      if (stop.time || stop.duration || stop.details) {
        const small = document.createElement("small");
        small.textContent = [stop.time, stop.duration, stop.details]
          .filter(Boolean)
          .join(" · ");
        item.append(small);
      }
      if (stop.url && /^https:\/\//i.test(stop.url)) {
        const a = document.createElement("a");
        a.href = stop.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = "Open reference ↗";
        a.className = "reference-link";
        item.append(a);
      }
      card.append(item);
    });
    resultContent.append(card);
  });

  if (!plan.days || !plan.days.length) {
    const p = document.createElement("p");
    p.textContent =
      "The response did not contain a day-by-day plan. Please try again.";
    resultContent.append(p);
  }
  addMapToTrip(plan, destination, transport);
}

async function loadGoogleMaps() {
  if (window.google?.maps) return;
  if (window.__tripmateGoogleMapsPromise)
    return window.__tripmateGoogleMapsPromise;

  window.__tripmateGoogleMapsPromise = (async () => {
    const configResponse = await fetch("/.netlify/functions/maps-config", {
      cache: "no-store",
    });
    const config = await readJson(configResponse);
    if (!configResponse.ok || !config.browserApiKey) {
      throw new Error(
        config.error || "Google Maps browser key is not configured in Netlify."
      );
    }
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent( config.browserApiKey )}&v=weekly&loading=async`;
      script.async = true;
      script.onload = resolve;
      script.onerror = () =>
        reject(
          new Error(
            "Google Maps could not be loaded. Check the browser API key and its restrictions."
          )
        );
      document.head.append(script);
    });
  })();
  return window.__tripmateGoogleMapsPromise;
}

async function searchMapbox(query, extraParams = {}) {
  const url = new URL("https://api.mapbox.com/search/searchbox/v1/forward");
  url.searchParams.set("q", query);
  url.searchParams.set("access_token", MAPBOX_ACCESS_TOKEN);
  url.searchParams.set("limit", "10");
  url.searchParams.set("language", "en");
  Object.entries(extraParams).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "")
      url.searchParams.set(key, String(value));
  });
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`Mapbox place search HTTP ${response.status}.`);
  return response.json();
}

function distanceInKm(a, b) {
  const rad = (n) => (n * Math.PI) / 180;
  const lat1 = rad(a[1]),
    lat2 = rad(b[1]);
  const dLat = rad(b[1] - a[1]),
    dLon = rad(b[0] - a[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

async function getDestinationInfo(destination) {
  const data = await searchMapbox(destination, {
    types: "place,locality,region,district",
  });
  const feature = data.features?.[0];
  const center = feature?.geometry?.coordinates;
  if (!center || center.length !== 2)
    throw new Error(`Destination could not be found: ${destination}`);
  const bbox = feature.properties?.bbox ||
    feature.bbox || [
      center[0] - 0.2,
      center[1] - 0.15,
      center[0] + 0.2,
      center[1] + 0.15,
    ];
  const diagonal = distanceInKm([bbox[0], bbox[1]], [bbox[2], bbox[3]]);
  return {
    center,
    bbox: bbox.join(","),
    maxDistanceKm: Math.max(8, Math.min(30, diagonal * 0.28)),
  };
}

function normalizePlaceName(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getPlaceNameVariants(name) {
  const original = String(name || "").trim();
  const variants = [original];
  const simplified = original
    .replace(/\b(area|streets|street walk|riverfront walk)\b/gi, "")
    .replace(/\bwalk near\b.*$/i, "")
    .replace(/\band castle courtyards\b/gi, "")
    .replace(/\band lesser town streets\b/gi, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s,–-]+|[\s,–-]+$/g, "")
    .trim();
  if (simplified && simplified !== original) variants.push(simplified);
  const beforeAnd = simplified.split(/\s+and\s+/i)[0]?.trim();
  if (beforeAnd && beforeAnd !== simplified) variants.push(beforeAnd);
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
    const words = requested.split(" ").filter((word) => word.length > 2);
    if (!words.length) continue;
    const matches = words.filter((word) => candidate.includes(word)).length;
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
    "prague",
    "praha",
    "czech",
    "republic",
    "czechia",
    "street",
    "st",
  ]);
  const words = location
    .split(" ")
    .filter((word) => word.length > 2 && !ignored.has(word));
  if (!words.length) return 0;
  return words.filter((word) => address.includes(word)).length / words.length;
}

async function findBestStop(stop, destinationInfo, destination) {
  const stopName = String(stop.name || "").trim();
  const stopLocation = String(stop.location || "").trim();
  if (!stopName || !stopLocation) {
    console.warn(
      "[TRIPMATE MAP] Skipping stop without a specific location:",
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

  const allCandidates = new Map();
  for (const query of [...new Set(queries)]) {
    try {
      const data = await searchMapbox(query, {
        bbox: destinationInfo.bbox,
        proximity: destinationInfo.center.join(","),
        types: "poi,address,neighborhood,locality",
      });
      for (const feature of data.features || []) {
        const coordinates = feature.geometry?.coordinates;
        if (!coordinates || coordinates.length !== 2) continue;
        const properties = feature.properties || {};
        const candidateName =
          properties.name || properties.name_preferred || "";
        const candidateAddress =
          properties.full_address || properties.place_formatted || "";
        const distance = distanceInKm(destinationInfo.center, coordinates);
        if (distance > destinationInfo.maxDistanceKm) continue;
        const nameScore = scoreNameMatch(candidateName, nameVariants);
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
          nameScore * 0.65 + locationScore * 0.25 + proximityScore * 0.1;
        const key = coordinates.join(",");
        const candidate = {
          feature,
          coordinates,
          candidateName,
          candidateAddress,
          distance,
          nameScore,
          locationScore,
          totalScore,
        };
        const previous = allCandidates.get(key);
        if (!previous || candidate.totalScore > previous.totalScore)
          allCandidates.set(key, candidate);
      }
    } catch (error) {
      console.warn(
        "[TRIPMATE MAP] Search attempt failed:",
        query,
        error.message
      );
    }
  }

  const candidates = [...allCandidates.values()];
  if (!candidates.length) {
    console.warn("[TRIPMATE MAP] No confident match:", stopName, stopLocation);
    return null;
  }
  candidates.sort((a, b) => b.totalScore - a.totalScore);
  const best = candidates[0],
    second = candidates[1];
  if (best.nameScore < 0.6) {
    console.warn("[TRIPMATE MAP] Name match too weak:", stopName, best);
    return null;
  }
  if (
    second &&
    best.totalScore - second.totalScore < 0.035 &&
    best.nameScore < 0.95
  ) {
    console.warn(
      "[TRIPMATE MAP] Search result is ambiguous:",
      stopName,
      candidates.slice(0, 2)
    );
    return null;
  }
  return best;
}

function routeModeFromTransport(transport) {
  const value = String(transport || "").toLowerCase();
  if (value.includes("rental car") || value.includes("own car")) return "DRIVE";
  if (value.includes("public transport")) return "TRANSIT";
  if (value.includes("walking")) return "WALK";
  return null;
}

function formatDistance(meters) {
  return meters >= 1000
    ? `${(meters / 1000).toFixed(1)} km`
    : `${Math.round(meters)} m`;
}
function formatDuration(seconds) {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60),
    rest = mins % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

async function getGoogleRouteSummary(coordinates, mode) {
  const response = await fetch("/.netlify/functions/routes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      points: coordinates.map(([lng, lat]) => ({ lat, lng })),
      mode,
    }),
  });
  const payload = await readJson(response);
  if (!response.ok)
    throw new Error(
      payload.error || "Google Routes could not calculate this route."
    );
  return payload;
}

async function addMapToTrip(plan, destination, transport) {
  const section = document.createElement("section");
  section.className = "day-card trip-map-section";
  const heading = document.createElement("h3");
  heading.textContent = "Explore your trip on the map";
  section.append(heading);

  const mapElement = document.createElement("div");
  mapElement.id = "trip-map";
  Object.assign(mapElement.style, {
    width: "100%",
    height: "420px",
    borderRadius: "12px",
  });
  section.append(mapElement);

  const message = document.createElement("p");
  message.textContent = "Loading Google Maps and finding your places…";
  section.append(message);

  const legend = document.createElement("div");
  Object.assign(legend.style, {
    display: "flex",
    flexWrap: "wrap",
    gap: "16px",
    marginTop: "14px",
  });
  section.append(legend);

  const routeSummary = document.createElement("div");
  Object.assign(routeSummary.style, {
    display: "grid",
    gap: "9px",
    marginTop: "12px",
  });
  section.append(routeSummary);
  resultContent.prepend(section);

  const colors = [
    "#2878E5",
    "#F28C28",
    "#20A477",
    "#9256D8",
    "#D94F70",
    "#13A6B8",
    "#B58B22",
  ];

  try {
    await loadGoogleMaps();
    const destinationInfo = await getDestinationInfo(destination);
    const map = new google.maps.Map(mapElement, {
      center: {
        lat: destinationInfo.center[1],
        lng: destinationInfo.center[0],
      },
      zoom: 11,
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: true,
    });
    const bounds = new google.maps.LatLngBounds();
    let found = 0,
      skipped = 0,
      routeCount = 0;
    const missing = [];
    const mode = routeModeFromTransport(transport);

    for (let dayIndex = 0; dayIndex < (plan.days || []).length; dayIndex++) {
      const day = plan.days[dayIndex],
        color = colors[dayIndex % colors.length];
      const stops = day.stops || [],
        located = [];
      const legendItem = document.createElement("span");
      legendItem.textContent = `● Day ${day.day}`;
      legendItem.style.color = color;
      legend.append(legendItem);

      message.textContent = `Finding places for day ${day.day}…`;
      for (const stop of stops) {
        try {
          const candidate = await findBestStop(
            stop,
            destinationInfo,
            destination
          );
          if (!candidate) {
            skipped++;
            missing.push(`Day ${day.day}: ${stop.name || "Unnamed stop"}`);
            continue;
          }
          located.push({
            stop,
            coordinates: candidate.coordinates,
            address: candidate.address,
          });
        } catch (error) {
          skipped++;
          missing.push(`Day ${day.day}: ${stop.name || "Unnamed stop"}`);
          console.warn(
            "[TRIPMATE MAP] Could not locate stop:",
            stop.name,
            error
          );
        }
      }

      located.forEach((item, index) => {
        const position = { lat: item.coordinates[1], lng: item.coordinates[0] };
        const marker = new google.maps.Marker({
          position,
          map,
          title: item.stop.name || "Trip stop",
          label: {
            text: String(index + 1),
            color: "#ffffff",
            fontWeight: "700",
          },
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 13,
            fillColor: color,
            fillOpacity: 1,
            strokeColor: "#ffffff",
            strokeWeight: 2,
          },
        });
        const info = new google.maps.InfoWindow({ content: "" });
        const content = document.createElement("div");
        const title = document.createElement("strong");
        title.textContent = item.stop.name || "Trip stop";
        const place = document.createElement("p");
        place.textContent = item.stop.location || item.address || "";
        const dayLabel = document.createElement("p");
        dayLabel.textContent = `Day ${day.day} · Stop ${index + 1}`;
        content.append(title, place, dayLabel);
        info.setContent(content);
        marker.addListener("click", () => info.open({ anchor: marker, map }));
        bounds.extend(position);
        found++;
      });

      if (located.length >= 2 && mode) {
        message.textContent = `Calculating ${transport.toLowerCase()} route summary for day ${ day.day }…`;
        try {
          const route = await getGoogleRouteSummary(
            located.map((x) => x.coordinates),
            mode
          );
          const summary = document.createElement("div");
          summary.style.cssText =
            "font-size:13px;padding:10px 12px;border-radius:8px;background:#f1f3f7";
          summary.textContent = `Day ${day.day} · ${ mode === "DRIVE" ? "Driving" : mode === "TRANSIT" ? "Public transport" : "Walking" }: ${formatDistance(route.totalDistanceMeters)} · ${formatDuration( route.totalDurationSeconds )}`;
          routeSummary.append(summary);
          routeCount++;
        } catch (error) {
          const warning = document.createElement("div");
          warning.style.cssText = "font-size:13px;color:#a15c00";
          warning.textContent = `Day ${day.day}: route summary unavailable — ${error.message}`;
          routeSummary.append(warning);
        }
      } else {
        const note = document.createElement("div");
        note.style.cssText = "font-size:13px;color:#777b8d";
        note.textContent =
          located.length < 2
            ? `Day ${day.day}: not enough matched stops to calculate a route.`
            : "Choose a transport mode to calculate route summaries.";
        routeSummary.append(note);
      }
    }

    if (found) map.fitBounds(bounds, { padding: 55, maxZoom: 14 });
    message.textContent = `${found} places shown on Google Maps. ${skipped} places could not be matched. ${routeCount} route summaries calculated.`;
    if (missing.length) {
      const details = document.createElement("details");
      details.style.marginTop = "10px";
      const summary = document.createElement("summary");
      summary.textContent = "See places not matched on the map";
      const list = document.createElement("ul");
      missing.forEach((name) => {
        const li = document.createElement("li");
        li.textContent = name;
        list.append(li);
      });
      details.append(summary, list);
      section.append(details);
    }
    const note = document.createElement("p");
    note.style.cssText = "font-size:11px;color:#777b8d;margin-top:12px";
    note.textContent =
      "Google route distance and time are shown as text. Route lines are not drawn on the map because of Google Maps Platform EEA usage restrictions.";
    section.append(note);
  } catch (error) {
    console.error("[TRIPMATE MAP]", error);
    message.textContent = error.message;
  }
}

document.querySelector("#new-trip").addEventListener("click", () => {
  results.hidden = true;
  document.querySelector("#planner").scrollIntoView({ behavior: "smooth" });
});
