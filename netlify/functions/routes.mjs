export async function handler(event) {
  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "Method not allowed" })
    };
  }

  const apiKey = process.env.GOOGLE_ROUTES_API_KEY;

  if (!apiKey) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "Google Routes API key is not configured" })
    };
  }

  try {
    const body = JSON.parse(event.body || "{}");
    const points = body.points;
    const mode = body.mode || "WALK";

    if (!Array.isArray(points) || points.length < 2 || points.length > 25) {
      return {
        statusCode: 400,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ error: "Provide between 2 and 25 route points" })
      };
    }

    if (!["DRIVE", "WALK", "TRANSIT"].includes(mode)) {
      return {
        statusCode: 400,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ error: "Unsupported travel mode" })
      };
    }

    const legs = [];

    for (let i = 0; i < points.length - 1; i++) {
      const start = points[i];
      const end = points[i + 1];

      const validPoint = p =>
        Number.isFinite(Number(p?.lat)) &&
        Number.isFinite(Number(p?.lng));

      if (!validPoint(start) || !validPoint(end)) {
        throw new Error("Invalid route coordinates");
      }

      const response = await fetch(
        "https://routes.googleapis.com/directions/v2:computeRoutes",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": apiKey,
            "X-Goog-FieldMask": "routes.distanceMeters,routes.duration"
          },
          body: JSON.stringify({
            origin: {
              location: {
                latLng: {
                  latitude: Number(start.lat),
                  longitude: Number(start.lng)
                }
              }
            },
            destination: {
              location: {
                latLng: {
                  latitude: Number(end.lat),
                  longitude: Number(end.lng)
                }
              }
            },
            travelMode: mode
          }),
          signal: AbortSignal.timeout(20000)
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error?.message || `Google Routes API error: ${response.status}`
        );
      }

      const route = result.routes?.[0];

      if (!route) {
        throw new Error(`No route found for leg ${i + 1}`);
      }

      legs.push({
        distanceMeters: route.distanceMeters || 0,
        duration: route.duration || "0s"
      });
    }

    const totalDistanceMeters = legs.reduce(
      (sum, leg) => sum + leg.distanceMeters,
      0
    );

    const totalDurationSeconds = legs.reduce(
      (sum, leg) => sum + Number.parseInt(leg.duration, 10),
      0
    );

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode,
        legs,
        totalDistanceMeters,
        totalDurationSeconds
      })
    };
  } catch (error) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: error.message || "Route calculation failed" })
    };
  }
}
