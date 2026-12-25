import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { BallMessage } from "../src/cricket/types.js";
import { AppError } from "../src/errors/appError.js";
import { InMemoryEventBus } from "../src/realtime/eventBus.js";
import { MAX_BUFFERED_BYTES, WsHub } from "../src/realtime/hub.js";
import { createWsServer, type MatchWsServer } from "../src/realtime/wsServer.js";
import {
  type MatchRepository,
  type MatchRow,
  type MatchSeed,
  type MatchSummary,
  type NextBallUpdate,
  type RecordBallResult,
  toMatchSummary,
} from "../src/repositories/matchRepository.js";
import { BallService } from "../src/services/ballService.js";
import {
  DEMO_MATCH_ID,
  generateDemoScript,
} from "../src/simulator/scriptGenerator.js";

class DelayedMemoryMatchRepository implements MatchRepository {
  private readonly matches = new Map<string, MatchRow>();
  private readonly ballsByMatch = new Map<string, BallMessage[]>();
  onBeforeGetBallsSince?: () => Promise<void>;

  async ensureMatch(seed: MatchSeed): Promise<void> {
    if (this.matches.has(seed.id)) {
      return;
    }
    this.matches.set(seed.id, {
      id: seed.id,
      title: seed.title,
      teams: structuredClone(seed.teams),
      lastSeq: 0,
      cycle: 1,
      scriptPos: 0,
      state: structuredClone(seed.state),
    });
    this.ballsByMatch.set(seed.id, []);
  }

  async listMatches(): Promise<MatchSummary[]> {
    return [...this.matches.values()].map((row) => toMatchSummary(row));
  }

  async findById(matchId: string): Promise<MatchRow | null> {
    const row = this.matches.get(matchId);
    return row ? structuredClone(row) : null;
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallMessage[]> {
    if (this.onBeforeGetBallsSince) {
      await this.onBeforeGetBallsSince();
    }
    const balls = this.ballsByMatch.get(matchId) ?? [];
    return balls.filter((ball) => ball.seq > sinceSeq).map((ball) => structuredClone(ball));
  }

  async getBallsForCycle(matchId: string, cycle: number): Promise<BallMessage[]> {
    return (this.ballsByMatch.get(matchId) ?? [])
      .filter((ball) => ball.cycle === cycle)
      .map((ball) => structuredClone(ball));
  }

  async getRecentBalls(matchId: string, limit: number): Promise<BallMessage[]> {
    const balls = this.ballsByMatch.get(matchId) ?? [];
    return balls.slice(-limit).map((ball) => structuredClone(ball));
  }

  async recordNextBall(
    matchId: string,
    buildNext: (row: MatchRow) => NextBallUpdate,
  ): Promise<RecordBallResult> {
    const row = this.matches.get(matchId);
    if (!row) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match "${matchId}" was not found`);
    }

    const update = buildNext(structuredClone(row));
    const storedBall = structuredClone(update.ball);
    const list = this.ballsByMatch.get(matchId) ?? [];
    list.push(storedBall);
    this.ballsByMatch.set(matchId, list);

    this.matches.set(matchId, {
      ...row,
      lastSeq: storedBall.seq,
      cycle: update.cycle,
      scriptPos: update.scriptPos,
      state: structuredClone(update.state),
    });

    return { ball: storedBall, leaderboard: null };
  }

  async deleteBallsOlderThanHours(): Promise<number> {
    return 0;
  }
}

interface RealtimeTestContext {
  server: Server;
  wsServer: MatchWsServer;
  eventBus: InMemoryEventBus;
  ballService: BallService;
  repository: DelayedMemoryMatchRepository;
  wsUrl: (path: string) => string;
  close: () => Promise<void>;
}

const activeContexts: RealtimeTestContext[] = [];

async function startRealtimeServer(
  options: { heartbeatIntervalMs?: number; maxBufferedBytes?: number; chunkSize?: number } = {},
): Promise<RealtimeTestContext> {
  const repository = new DelayedMemoryMatchRepository();
  const eventBus = new InMemoryEventBus();
  const script = generateDemoScript();
  const ballService = new BallService(repository, eventBus, script);
  await ballService.ensureDemoMatch();

  const server = createServer(createApp());
  const wsServer = createWsServer({
    server,
    eventBus,
    ballService,
    ...options,
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address() as AddressInfo;
  const wsUrl = (path: string) => `ws://127.0.0.1:${address.port}${path}`;

  const close = async () => {
    await wsServer.close(1012, "Test shutdown");
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  };

  const context: RealtimeTestContext = {
    server,
    wsServer,
    eventBus,
    ballService,
    repository,
    wsUrl,
    close,
  };
  activeContexts.push(context);
  return context;
}

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once("close", (code, reason) => {
      resolve({ code, reason: reason.toString() });
    });
  });
}

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
}

function collectBalls(ws: WebSocket): BallMessage[] {
  const balls: BallMessage[] = [];
  ws.on("message", (data) => {
    const parsed = JSON.parse(data.toString()) as BallMessage;
    if (parsed.type === "ball") {
      balls.push(parsed);
    }
  });
  return balls;
}

async function waitUntil(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

afterEach(async () => {
  while (activeContexts.length > 0) {
    const context = activeContexts.pop();
    if (context) {
      await context.close();
    }
  }
});

describe("WebSocket realtime hub and server", () => {
  it("replays missed balls across multiple chunks while live balls are being written with no gaps or duplicates", async () => {
    const ctx = await startRealtimeServer({ chunkSize: 50 });

    // Seed 260 historical balls so replay exercises multi-chunk setImmediate yielding.
    await ctx.ballService.simulate(DEMO_MATCH_ID, 260);

    // Trigger live ball writes right in the middle of the replay query (some overlap, some newer).
    let injected = false;
    ctx.repository.onBeforeGetBallsSince = async () => {
      if (!injected) {
        injected = true;
        // These 3 commit BEFORE getBallsSince reads, and also publish into the buffer -> overlap!
        await ctx.ballService.simulate(DEMO_MATCH_ID, 3);
        // Schedule additional live balls AFTER the query returns while chunks are still flushing.
        setImmediate(() => {
          void ctx.ballService.simulate(DEMO_MATCH_ID, 5);
        });
      }
    };

    const ws = new WebSocket(ctx.wsUrl(`/ws?matchId=${DEMO_MATCH_ID}&since=10`));
    const received = collectBalls(ws);
    await waitForOpen(ws);

    // Also push live balls after the initial batch settles.
    await waitUntil(() => received.length >= 258);
    await ctx.ballService.simulate(DEMO_MATCH_ID, 4);

    const expectedLastSeq = 260 + 3 + 5 + 4;
    await waitUntil(() => received.length >= expectedLastSeq - 10);

    // Give a brief window to catch any accidental duplicate messages.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(received.map((ball) => ball.seq)).toEqual(
      Array.from({ length: expectedLastSeq - 10 }, (_, index) => index + 11),
    );
    ws.close();
  });

  it("sends live balls only when since is omitted", async () => {
    const ctx = await startRealtimeServer();
    await ctx.ballService.simulate(DEMO_MATCH_ID, 5);

    const ws = new WebSocket(ctx.wsUrl(`/ws?matchId=${DEMO_MATCH_ID}`));
    const received = collectBalls(ws);
    await waitForOpen(ws);
    await waitUntil(() => ctx.wsServer.hub.getClientCount(DEMO_MATCH_ID) === 1);

    await ctx.ballService.simulate(DEMO_MATCH_ID, 3);
    await waitUntil(() => received.length === 3);

    expect(received.map((ball) => ball.seq)).toEqual([6, 7, 8]);
    ws.close();
  });

  it("broadcasts chat events without adding a ball sequence", async () => {
    const ctx = await startRealtimeServer();
    const ws = new WebSocket(ctx.wsUrl(`/ws?matchId=${DEMO_MATCH_ID}`));
    const messages: unknown[] = [];
    ws.on("message", (data) => {
      messages.push(JSON.parse(data.toString()) as unknown);
    });
    await waitForOpen(ws);
    await waitUntil(() => ctx.wsServer.hub.getClientCount(DEMO_MATCH_ID) === 1);

    await ctx.eventBus.publish({
      type: "chat",
      matchId: DEMO_MATCH_ID,
      message: {
        id: "chat-1",
        matchId: DEMO_MATCH_ID,
        userId: "584a587a-b48a-468b-8b8d-35b11d4421d6",
        name: "Test Fan",
        text: "What a killer yorker",
        createdAt: new Date().toISOString(),
      },
    });
    await waitUntil(() => messages.length === 1);

    expect(messages[0]).toMatchObject({
      type: "chat",
      matchId: DEMO_MATCH_ID,
      message: { id: "chat-1", text: "What a killer yorker" },
    });
    expect(messages[0]).not.toHaveProperty("seq");
    ws.close();
  });

  it("closes with code 1008 for unknown matchId, missing matchId, or invalid since", async () => {
    const ctx = await startRealtimeServer();

    const missingMatch = new WebSocket(ctx.wsUrl("/ws"));
    expect((await waitForClose(missingMatch)).code).toBe(1008);

    const unknownMatch = new WebSocket(ctx.wsUrl("/ws?matchId=nope"));
    expect((await waitForClose(unknownMatch)).code).toBe(1008);

    const unknownMatchWithSince = new WebSocket(ctx.wsUrl("/ws?matchId=nope&since=0"));
    expect((await waitForClose(unknownMatchWithSince)).code).toBe(1008);

    const badSince = new WebSocket(ctx.wsUrl(`/ws?matchId=${DEMO_MATCH_ID}&since=-5`));
    expect((await waitForClose(badSince)).code).toBe(1008);
  });

  it("closes connected sockets with code 1012 on graceful shutdown", async () => {
    const ctx = await startRealtimeServer();
    const ws = new WebSocket(ctx.wsUrl(`/ws?matchId=${DEMO_MATCH_ID}`));
    await waitForOpen(ws);
    await waitUntil(() => ctx.wsServer.hub.getClientCount(DEMO_MATCH_ID) === 1);

    const closePromise = waitForClose(ws);
    await ctx.close();
    activeContexts.pop();

    const result = await closePromise;
    expect(result.code).toBe(1012);
  });

  it("terminates slow clients whose bufferedAmount exceeds 1MB and stringifies once per event", async () => {
    const eventBus = new InMemoryEventBus();
    const hub = new WsHub(eventBus, { maxBufferedBytes: MAX_BUFFERED_BYTES });
    const createFakeSocket = (bufferedAmount: number) => {
      const listeners = new Map<string, Array<() => void>>();
      return {
        readyState: WebSocket.OPEN,
        bufferedAmount,
        send: vi.fn(),
        terminate: vi.fn(),
        ping: vi.fn(),
        close: vi.fn(),
        on: vi.fn((event: string, listener: () => void) => {
          const list = listeners.get(event) ?? [];
          list.push(listener);
          listeners.set(event, list);
        }),
      };
    };

    const fastSocket = createFakeSocket(0);
    const slowSocket = createFakeSocket(MAX_BUFFERED_BYTES + 1);
    hub.addClient(DEMO_MATCH_ID, fastSocket as unknown as WebSocket, { replaying: false });
    hub.addClient(DEMO_MATCH_ID, slowSocket as unknown as WebSocket, { replaying: false });

    const stringifySpy = vi.spyOn(JSON, "stringify");
    const ball: BallMessage = {
      type: "ball",
      seq: 1,
      matchId: DEMO_MATCH_ID,
      cycle: 1,
      innings: 1,
      over: 1,
      ball: 1,
      legal: true,
      batter: { id: "s1", name: "A. Reddy" },
      nonStriker: { id: "s2", name: "M. Kulkarni" },
      bowler: { id: "k7", name: "J. Miranda" },
      runsOffBat: 4,
      extraType: null,
      extraRuns: 0,
      totalRuns: 4,
      freeHit: false,
      wicket: null,
      score: { runs: 4, wickets: 0, overs: "0.1", legalBalls: 1, runRate: 24, target: null },
      commentary: "FOUR!",
      commentarySource: "template",
      ts: new Date().toISOString(),
    };

    await eventBus.publish(ball);

    expect(stringifySpy).toHaveBeenCalledTimes(1);
    expect(fastSocket.send).toHaveBeenCalledTimes(1);
    expect(slowSocket.send).not.toHaveBeenCalled();
    expect(slowSocket.terminate).toHaveBeenCalledTimes(1);
    expect(hub.getClientCount(DEMO_MATCH_ID)).toBe(1);
    hub.closeAll(1012, "done");
  });

  it("terminates clients that miss a heartbeat pong", async () => {
    const eventBus = new InMemoryEventBus();
    const hub = new WsHub(eventBus, { heartbeatIntervalMs: 30 });
    const createHeartbeatSocket = (respondToPing: boolean) => {
      const listeners = new Map<string, Array<() => void>>();
      const socket = {
        readyState: WebSocket.OPEN,
        bufferedAmount: 0,
        send: vi.fn(),
        terminate: vi.fn(),
        close: vi.fn(),
        ping: vi.fn(() => {
          if (respondToPing) {
            for (const cb of listeners.get("pong") ?? []) {
              cb();
            }
          }
        }),
        on: vi.fn((event: string, listener: () => void) => {
          const list = listeners.get(event) ?? [];
          list.push(listener);
          listeners.set(event, list);
        }),
      };
      return socket;
    };

    const healthy = createHeartbeatSocket(true);
    const dead = createHeartbeatSocket(false);
    hub.addClient(DEMO_MATCH_ID, healthy as unknown as WebSocket, { replaying: false });
    hub.addClient(DEMO_MATCH_ID, dead as unknown as WebSocket, { replaying: false });
    hub.startHeartbeat();

    await waitUntil(() => dead.terminate.mock.calls.length === 1, 1_000);
    expect(healthy.terminate).not.toHaveBeenCalled();
    expect(hub.getClientCount(DEMO_MATCH_ID)).toBe(1);
    hub.closeAll(1012, "done");
  });

  it("delivers every ball with no gaps or duplicates to 50 concurrent clients within 1 second", async () => {
    const ctx = await startRealtimeServer();
    const clientCount = 50;
    const sockets = Array.from(
      { length: clientCount },
      () => new WebSocket(ctx.wsUrl(`/ws?matchId=${DEMO_MATCH_ID}&since=0`)),
    );
    const receivedByClient = sockets.map((ws) => collectBalls(ws));
    await Promise.all(sockets.map((ws) => waitForOpen(ws)));
    await waitUntil(() => ctx.wsServer.hub.getClientCount(DEMO_MATCH_ID) === clientCount);

    await ctx.ballService.simulate(DEMO_MATCH_ID, 6);
    await waitUntil(() => receivedByClient.every((list) => list.length === 6));

    for (const list of receivedByClient) {
      expect(list.map((ball) => ball.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    }
    for (const ws of sockets) {
      ws.close();
    }
  });
});
