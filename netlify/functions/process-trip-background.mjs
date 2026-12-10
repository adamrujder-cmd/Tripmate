
export const config = {
  background: true
};

const log = (message, data = {}) => {
  console.info("[TRIPMATE BACKGROUND]", message, data);
};

const supabaseRequest = async (path, secretKey, options = {}) => {
  const url = process.env.SUPABASE_URL.replace(/\/+$/, "");

  return fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: {
      "apikey": secretKey,
      "Authorization": `Bearer ${secretKey}`,
      "Content-Type": "application/json",
      ...options.headers
    }
  });
};

export default async (request) => {
  const secretKey = process.env.SUPABASE_SECRET_KEY;

  if (!secretKey || !process.env.SUPABASE_URL) {
    throw new Error("Supabase environment variables are missing.");
  }

  const { jobId } = await request.json();

  if (!jobId || !/^[0-9a-f-]{36}$/i.test(jobId)) {
    throw new Error("Invalid job ID.");
  }

  log("Background job started", { jobId });

  const jobResponse = await supabaseRequest(
    `trip_jobs?id=eq.${jobId}&select=id,input`,
    secretKey
  );

  if (!jobResponse.ok) {
    throw new Error("Could not load trip job.");
  }

  const jobs = await jobResponse.json();
  const job = jobs[0];

  if (!job) {
    throw new Error("Trip job not found.");
  }

  const updateJob = async (values) => {
    const response = await supabaseRequest(
      `trip_jobs?id=eq.${jobId}`,
      secretKey,
      {
        method: "PATCH",
        headers: {
          "Prefer": "return=minimal"
        },
        body: JSON.stringify({
          ...values,
          updated_at: new Date().toISOString()
        })
      }
    );

    if (!response.ok) {
      throw new Error("Could not update trip job.");
    }
  };

  try {
    await updateJob({
      status: "processing",
      error_text: null
    });

    const origin = new URL(request.url).origin;

    log("Calling existing itinerary generator", { jobId });

    const response = await fetch(
      `${origin}/.netlify/functions/plan`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(job.input)
      }
    );

    const responseText = await response.text();

    let payload;

    try {
      payload = JSON.parse(responseText);
    } catch {
      throw new Error("The itinerary generator returned invalid data.");
    }

    if (!response.ok || !payload.itinerary) {
      throw new Error(
        payload.error || "The itinerary could not be generated."
      );
    }

    await updateJob({
      status: "completed",
      result: payload.itinerary,
      error_text: null,
      completed_at: new Date().toISOString()
    });

    log("Background job completed", { jobId });

  } catch (error) {
    log("Background job failed", {
      jobId,
      message: error.message
    });

    try {
      await updateJob({
        status: "failed",
        error_text: error.message.slice(0, 1000),
        completed_at: new Date().toISOString()
      });
    } catch (updateError) {
      log("Could not save job failure", {
        jobId,
        message: updateError.message
      });
    }
  }
};
