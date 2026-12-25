import WebSocket from "ws";

const baseUrl = process.argv[2];
const clientCount = parsePositiveInt(process.env.LOADTEST_CLIENTS, 50);
const durationMs = parsePositiveInt(process.env.LOADTEST_DURATION_MS, 60_000);
const matchId = process.env.LOADTEST_MATCH_ID ?? "demo";
const staggerMs = parseNonNegativeInt(process.env.LOADTEST_STAGGER_MS, 25);
const connectTimeoutMs = parsePositiveInt(process.env.LOADTEST_CONNECT_TIMEOUT_MS, 30_000);
const maxAllowedSpreadMs = 1000;

function parsePositiveInt(raw, fallback) {
  if (!raw) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInt(raw, fallback) {
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function percentile(values, p) {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}

function average(values) {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function toWebSocketUrl(rawBaseUrl, targetMatchId, sinceSeq) {
  const url = new URL(rawBaseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/ws";
  url.search = "";
  url.searchParams.set("matchId", targetMatchId);
  url.searchParams.set("since", String(sinceSeq));
  return url.toString();
}

function connectClient(wsUrl, index, arrivalsBySeq) {
  const state = {
    index,
    connected: false,
    closedUnexpectedly: false,
    error: null,
    lastSeq: null,
    seqs: [],
    gaps: 0,
    duplicates: 0,
    tsDelays: [],
  };

  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;

    const finishOpen = () => {
      if (!settled) {
        settled = true;
        resolve({ ws, state });
      }
    };

    let timedOut = false;
    const timer = setTimeout(() => {
      if (!state.connected) {
        timedOut = true;
        state.error = new Error(`Connection timeout after ${connectTimeoutMs / 1000}s`);
        ws.terminate();
        finishOpen();
      }
    }, connectTimeoutMs);

    ws.on("unexpected-response", (_request, response) => {
      clearTimeout(timer);
      state.error = new Error(`Unexpected HTTP ${response.statusCode} during upgrade`);
      ws.terminate();
      finishOpen();
    });

    ws.on("open", () => {
      clearTimeout(timer);
      state.connected = true;
      finishOpen();
    });

    ws.on("message", (data) => {
      const receivedAt = Date.now();
      let message;
      try {
        message = JSON.parse(data.toString());
      } catch {
        return;
      }

      if (message?.type !== "ball" || typeof message.seq !== "number") {
        return;
      }

      const seq = message.seq;
      if (state.lastSeq !== null) {
        if (seq <= state.lastSeq) {
          state.duplicates += 1;
          return;
        }
        if (seq > state.lastSeq + 1) {
          state.gaps += seq - state.lastSeq - 1;
        }
      }

      state.lastSeq = seq;
      state.seqs.push(seq);

      const parsedTs = Date.parse(message.ts);
      if (Number.isFinite(parsedTs)) {
        state.tsDelays.push(receivedAt - parsedTs);
      }

      let arrivals = arrivalsBySeq.get(seq);
      if (!arrivals) {
        arrivals = [];
        arrivalsBySeq.set(seq, arrivals);
      }
      arrivals.push(receivedAt);
    });

    ws.on("error", (error) => {
      if (!timedOut && !state.error) {
        state.error = error;
      }
    });

    ws.on("close", (code, reason) => {
      clearTimeout(timer);
      if (!state.connected) {
        if (!state.error) {
          state.error = new Error(`Closed before open (code=${code}, reason=${reason.toString()})`);
        }
        finishOpen();
      }
    });
  });
}

async function main() {
  if (!baseUrl) {
    console.error("Usage: npm run loadtest -- <base-url>");
    process.exitCode = 1;
    return;
  }

  const healthUrl = new URL("/api/health", baseUrl);
  const healthResponse = await fetch(healthUrl, { signal: AbortSignal.timeout(10_000) });
  const healthBody = await healthResponse.json();
  if (!healthResponse.ok || healthBody.status !== "ok") {
    throw new Error(`Health check failed with HTTP ${healthResponse.status}`);
  }

  const matchUrl = new URL(`/api/matches/${encodeURIComponent(matchId)}`, baseUrl);
  const matchResponse = await fetch(matchUrl, { signal: AbortSignal.timeout(10_000) });
  if (!matchResponse.ok) {
    throw new Error(`Match lookup failed with HTTP ${matchResponse.status}`);
  }
  const matchDetail = await matchResponse.json();
  const startSeq = typeof matchDetail.lastSeq === "number" ? matchDetail.lastSeq : 0;

  const wsUrl = toWebSocketUrl(baseUrl, matchId, startSeq);
  console.info(
    `Opening ${clientCount} WebSocket client(s) to ${wsUrl} for ${durationMs / 1000}s...`,
  );

  const arrivalsBySeq = new Map();
  const openStartMs = Date.now();
  const connections = await Promise.all(
    Array.from({ length: clientCount }, (_, index) =>
      new Promise((resolve) => {
        if (staggerMs === 0 || index === 0) {
          resolve(connectClient(wsUrl, index, arrivalsBySeq));
          return;
        }
        setTimeout(() => {
          resolve(connectClient(wsUrl, index, arrivalsBySeq));
        }, index * staggerMs);
      }),
    ),
  );
  const openElapsedMs = Date.now() - openStartMs;

  const connectedClients = connections.filter((entry) => entry.state.connected);
  if (connectedClients.length !== clientCount) {
    const failedClients = connections.filter((entry) => !entry.state.connected);
    for (const entry of failedClients) {
      console.error(
        `Client #${entry.state.index} failed:`,
        entry.state.error?.message ?? "closed before open",
      );
    }
    for (const entry of connections) {
      entry.ws.close(1000, "Aborting loadtest");
    }
    throw new Error(
      `Only ${connectedClients.length}/${clientCount} WebSocket clients connected`,
    );
  }

  // Only measure fan-out spread for balls emitted after every client finished connecting.
  let warmUpMaxSeq = startSeq;
  for (const seq of arrivalsBySeq.keys()) {
    if (seq > warmUpMaxSeq) {
      warmUpMaxSeq = seq;
    }
  }
  console.info(
    `All ${connectedClients.length}/${clientCount} clients connected in ${openElapsedMs}ms. Measuring live fan-out for ${durationMs / 1000}s...`,
  );

  await new Promise((resolve) => setTimeout(resolve, durationMs));

  const closedPromises = connections.map(
    ({ ws }) =>
      new Promise((resolve) => {
        if (ws.readyState === WebSocket.CLOSED) {
          resolve();
          return;
        }
        const closeTimer = setTimeout(() => {
          ws.terminate();
          resolve();
        }, 3_000);
        ws.once("close", () => {
          clearTimeout(closeTimer);
          resolve();
        });
        ws.close(1000, "Loadtest complete");
      }),
  );
  await Promise.all(closedPromises);

  const states = connections.map((entry) => entry.state);
  const counts = states.map((state) => state.seqs.length);
  const minBalls = Math.min(...counts);
  const maxBalls = Math.max(...counts);
  const totalGaps = states.reduce((sum, state) => sum + state.gaps, 0);
  const totalDuplicates = states.reduce((sum, state) => sum + state.duplicates, 0);

  // Check completeness across all balls, and fan-out spread strictly on live balls.
  const liveSpreads = [];
  let liveBallsCount = 0;
  const allTsDelays = states.flatMap((state) => state.tsDelays);
  let missedBalls = 0;

  for (const [seq, arrivals] of arrivalsBySeq) {
    if (arrivals.length < clientCount) {
      missedBalls += clientCount - arrivals.length;
    }
    if (seq > warmUpMaxSeq) {
      liveBallsCount += 1;
      if (arrivals.length >= 2) {
        const first = Math.min(...arrivals);
        const last = Math.max(...arrivals);
        liveSpreads.push(last - first);
      }
    }
  }

  const spreadAvg = average(liveSpreads).toFixed(1);
  const spreadP95 = percentile(liveSpreads, 95).toFixed(1);
  const spreadMax = (liveSpreads.length > 0 ? Math.max(...liveSpreads) : 0).toFixed(1);
  const tsAvg = average(allTsDelays).toFixed(1);
  const tsP95 = percentile(allTsDelays, 95).toFixed(1);
  const tsMax = (allTsDelays.length > 0 ? Math.max(...allTsDelays) : 0).toFixed(1);

  console.info("\n=== Krikbuzz Live WebSocket Load Test Report ===");
  console.info(`Target:              ${baseUrl}`);
  console.info(`Clients connected:   ${connectedClients.length}/${clientCount} (${openElapsedMs}ms)`);
  console.info(`Total balls seen:    ${arrivalsBySeq.size} (min=${minBalls}, max=${maxBalls} per client)`);
  console.info(`Live balls measured: ${liveBallsCount} (seq > ${warmUpMaxSeq})`);
  console.info(`Gaps:                ${totalGaps}`);
  console.info(`Duplicates:          ${totalDuplicates}`);
  console.info(`Missed deliveries:   ${missedBalls}`);
  console.info(`Live fan-out spread: avg=${spreadAvg}ms, p95=${spreadP95}ms, max=${spreadMax}ms`);
  console.info(`Delay vs ball.ts:    avg=${tsAvg}ms, p95=${tsP95}ms, max=${tsMax}ms`);
  console.info("(Note: delay vs ball.ts against a remote host includes client-server clock skew.)");

  const maxSpread = liveSpreads.length > 0 ? Math.max(...liveSpreads) : 0;
  if (liveBallsCount === 0) {
    throw new Error("Load test received 0 live balls during the measurement window");
  }
  if (totalGaps > 0 || totalDuplicates > 0 || missedBalls > 0) {
    throw new Error(
      `Load test detected delivery issues: gaps=${totalGaps}, duplicates=${totalDuplicates}, missed=${missedBalls}`,
    );
  }
  if (maxSpread > maxAllowedSpreadMs) {
    throw new Error(
      `Max live fan-out spread ${maxSpread.toFixed(1)}ms exceeded ${maxAllowedSpreadMs}ms`,
    );
  }
}

main().catch((error) => {
  console.error("\nLoad test failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
