const baseUrl = process.argv[2];

if (!baseUrl) {
  console.error("Usage: npm run loadtest -- <base-url>");
  process.exitCode = 1;
} else {
  try {
    const healthUrl = new URL("/api/health", baseUrl);
    const response = await fetch(healthUrl, { signal: AbortSignal.timeout(10_000) });
    const body = await response.json();

    if (!response.ok || body.status !== "ok") {
      throw new Error(`Health check returned HTTP ${response.status}`);
    }

    console.info(`Service smoke check passed: ${healthUrl.href}`);
    console.info("The 50-client WebSocket load test is added with Module 3.");
  } catch (error) {
    console.error("Service smoke check failed", error);
    process.exitCode = 1;
  }
}
