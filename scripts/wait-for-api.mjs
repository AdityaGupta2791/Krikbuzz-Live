const healthUrl = "http://127.0.0.1:3000/api/health";
const startupDeadline = Date.now() + 90_000;
let waitingWasLogged = false;
let lastError = "The API health check did not return status ok.";

while (Date.now() < startupDeadline) {
  try {
    const response = await fetch(healthUrl, { signal: AbortSignal.timeout(2_000) });
    if (response.ok) {
      const payload = await response.json();
      if (typeof payload === "object" && payload !== null && "status" in payload && payload.status === "ok") {
        process.exit(0);
      }
    }
    lastError = `The API returned HTTP ${response.status} without a healthy status.`;
  } catch (error) {
    lastError = error instanceof Error ? error.message : "The API health check failed.";
  }

  if (!waitingWasLogged) {
    console.info("Waiting for the API server before starting Vite...");
    waitingWasLogged = true;
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
}

console.error(`The API server did not become healthy within 90 seconds: ${lastError}`);
process.exitCode = 1;
