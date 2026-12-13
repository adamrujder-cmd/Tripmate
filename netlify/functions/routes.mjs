const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  }
});

const GOOGLE_ROUTES_URL =
  "https://routes.googleapis.com/directions/v2:computeRoutes";

const FIELD_MASK =
  "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline";

function isValidPoint(point) {
  return (
    point &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180
  );
}

function secondsFromDuration(value) {
  const match = String(value || "").match(/^([\d.]+)s$/);
  return match ? Number(match[1]) : null;
}

async function calculateLeg(origin, destination, travelMode, apiKey) {
  const requestBody = {
    origin: {
      location: {
        latLng: {
          latitude: origin.lat,
          longitude: origin.lng
        }
      }
    },
    destination: {
      location: {
        latLng: {
          latitude: destination.lat,
          longitude: destination.lng
        }
      }
    },
    travelMode,
    polylineQuality: "OVERVIEW",
    languageCode: "en"
  };

  const response = await fetch(GOOGLE_ROUTES_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": FIELD_MASK
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(20000)
  });

  const data = await response.json();

  if (!response.ok) {
    const message =
      data?.error?.message ||
      `Google Routes API returned HTTP ${response.status}`;

    throw new Error(message);
  }

  const route = data.routes?.[0];

  if (!route) {
    throw new Error("Google could not find a route for this section.");
  }

  return {
    distanceMeters: route.distanceMeters ?? null,
    durationSeconds: secondsFromDuration(route.duration),
    encodedPolyline: route.polyline?.encodedPolyline ?? null
  };
}

export default async (request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }

  if (request.method !== "POST") {
    return json(405, { error: "Method not allowed." });
  }

  const apiKey = process.env.GOOGLE_ROUTES_API_KEY;

  if (!apiKey) {
    console.error("[TRIPMATE ROUTES] Missing GOOGLE_ROUTES_API_KEY");

    return json(503, {
      error: "Google Routes is not configured in Netlify."
    });
  }

  let input;

  try {
    input = await request.json();
  } catch {
    return json(400, {
      error: "Invalid JSON request."
    });
  }

  const points = input.points;
  const requestedMode = String(input.mode || "").toUpperCase();

  const allowedModes = new Set(["DRIVE", "WALK", "TRANSIT"]);

  if (!allowedModes.has(requestedMode)) {
    return json(400, {
      error: "Unsupported travel mode. Use DRIVE, WALK or TRANSIT."
    });
  }

  if (!Array.isArray(points) || points.length < 2) {
    return json(400, {
      error: "At least two route points are required."
    });
  }

  if (points.length > 25) {
    return json(400, {
      error: "A route can contain at most 25 points."
    });
  }

  if (!points.every(isValidPoint)) {
    return json(400, {
      error: "One or more route coordinates are invalid."
    });
  }

  const legs = [];
  let totalDistanceMeters = 0;
  let totalDurationSeconds = 0;

  for (let index = 0; index < points.length - 1; index++) {
    try {
      const result = await calculateLeg(
        points[index],
        points[index + 1],
        requestedMode,
        apiKey
      );

      legs.push({
        fromIndex: index,
        toIndex: index + 1,
        ...result
      });

      if (result.distanceMeters !== null) {
        totalDistanceMeters += result.distanceMeters;
      }

      if (result.durationSeconds !== null) {
        totalDurationSeconds += result.durationSeconds;
      }
    } catch (error) {
      console.error("[TRIPMATE ROUTES] Route leg failed:", {
        leg: index + 1,
        mode: requestedMode,
        message: error.message
      });

      return json(502, {
        error: `Could not calculate route section ${index + 1}: ${error.message}`,
        failedLeg: index + 1,
        mode: requestedMode
      });
    }
  }

  return json(200, {
    mode: requestedMode,
    legs,
    totalDistanceMeters,
    totalDurationSeconds
  });
};

