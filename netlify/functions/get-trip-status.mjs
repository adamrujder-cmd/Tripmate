
const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  }
});

export default async (request) => {
  if (request.method !== "GET") {
    return json(405, { error: "Method not allowed." });
  }

  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const secretKey = process.env.SUPABASE_SECRET_KEY;

  if (!supabaseUrl || !secretKey) {
    return json(503, {
      error: "Database connection is not configured."
    });
  }

  const jobId = new URL(request.url).searchParams.get("jobId");

  if (!jobId || !/^[0-9a-f-]{36}$/i.test(jobId)) {
    return json(400, { error: "Invalid job ID." });
  }

  try {
    const response = await fetch(
      `${supabaseUrl}/rest/v1/trip_jobs?id=eq.${encodeURIComponent(jobId)}&select=id,status,result,error`,
      {
        headers: {
          "apikey": secretKey,
          "Authorization": `Bearer ${secretKey}`
        }
      }
    );

    if (!response.ok) {
      console.error("[TRIPMATE] Status lookup failed", response.status);
      return json(502, {
        error: "Could not check trip status."
      });
    }

    const rows = await response.json();
    const job = rows[0];

    if (!job) {
      return json(404, { error: "Trip not found." });
    }

    return json(200, {
      jobId: job.id,
      status: job.status,
      itinerary: job.result,
      error: job.error
    });

  } catch (error) {
    console.error("[TRIPMATE] Status request failed", error.message);
    return json(502, {
      error: "Database connection failed."
    });
  }
};
