
const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  }
});

export default async (request) => {
  if (request.method !== "POST") {
    return json(405, { error: "Method not allowed." });
  }

  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const secretKey = process.env.SUPABASE_SECRET_KEY;

  if (!supabaseUrl || !secretKey) {
    return json(503, { error: "Database connection is not configured." });
  }

  let trip;

  try {
    trip = await request.json();
  } catch {
    return json(400, { error: "Invalid trip data." });
  }

  const destination = String(trip.destination || "").trim();

  if (!destination) {
    return json(400, { error: "Please enter a destination." });
  }

  const input = {
    destination: destination.slice(0, 100),
    accommodation: String(trip.accommodation || "").slice(0, 180),
    days: Math.min(14, Math.max(1, Number.parseInt(trip.days, 10) || 5)),
    travelMonth: String(trip.travelMonth || "Flexible / not decided").slice(0, 40),
    seasonPreference: String(trip.seasonPreference || "Recommend the best season").slice(0, 60),
    party: String(trip.party || "Two adults").slice(0, 40),
    style: String(trip.style || "A balanced mix of experiences").slice(0, 180),
    budget: String(trip.budget || "Moderate").slice(0, 40),
    transport: String(trip.transport || "Not sure yet").slice(0, 80),
    pace: String(trip.pace || "Balanced").slice(0, 80),
    notes: String(trip.notes || "").slice(0, 1000)
  };

  const headers = {
    "apikey": secretKey,
    "Authorization": `Bearer ${secretKey}`,
    "Content-Type": "application/json"
  };

  let jobId;

  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/trip_jobs`, {
      method: "POST",
      headers: {
        ...headers,
        "Prefer": "return=representation"
      },
      body: JSON.stringify({ status: "queued", input })
    });

    if (!response.ok) {
      console.error("[TRIPMATE] Database insert failed", response.status, await response.text());
      return json(502, { error: "Could not create your trip. Please try again." });
    }

    const rows = await response.json();
    jobId = rows?.[0]?.id;

    if (!jobId) {
      return json(502, { error: "The trip could not be saved." });
    }

    const backgroundUrl = new URL(
      "/.netlify/functions/process-trip-background",
      request.url
    );

    const backgroundResponse = await fetch(backgroundUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId })
    });

    if (backgroundResponse.status !== 202) {
      const details = await backgroundResponse.text();

      await fetch(`${supabaseUrl}/rest/v1/trip_jobs?id=eq.${jobId}`, {
        method: "PATCH",
        headers: { ...headers, "Prefer": "return=minimal" },
        body: JSON.stringify({
          status: "failed",
          error: "Could not start background processing.",
          updated_at: new Date().toISOString(),
          completed_at: new Date().toISOString()
        })
      });

      console.error("[TRIPMATE] Background trigger failed", {
        status: backgroundResponse.status,
        details
      });

      return json(502, { error: "The trip was saved but processing could not start. Please try again." });
    }

    console.info("[TRIPMATE] Background processing accepted", { jobId });

    return json(202, {
      jobId,
      status: "queued"
    });

  } catch (error) {
    console.error("[TRIPMATE] Start trip failed", error.message);
    return json(502, { error: "Could not start your trip. Please try again." });
  }
};
