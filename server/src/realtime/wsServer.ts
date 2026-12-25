import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { z } from "zod";
import WebSocket, { WebSocketServer } from "ws";
import { AppError } from "../errors/appError.js";
import type { BallService } from "../services/ballService.js";
import type { EventBus } from "./eventBus.js";
import { WsHub, type WsHubOptions } from "./hub.js";

const matchIdSchema = z.string().trim().min(1).max(64);
const sinceSchema = z
  .string()
  .regex(/^\d+$/)
  .transform((value) => Number(value))
  .refine((value) => Number.isSafeInteger(value) && value <= 2_147_483_647);

export interface CreateWsServerOptions extends WsHubOptions {
  server: Server;
  eventBus: EventBus;
  ballService: BallService;
}

export interface MatchWsServer {
  readonly wss: WebSocketServer;
  readonly hub: WsHub;
  close(code?: number, reason?: string): Promise<void>;
}

export function createWsServer(options: CreateWsServerOptions): MatchWsServer {
  const { server, eventBus, ballService, ...hubOptions } = options;
  const wss = new WebSocketServer({ noServer: true });
  const hub = new WsHub(eventBus, hubOptions);
  hub.startHeartbeat();

  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    let url: URL;
    try {
      url = new URL(request.url ?? "/", "http://localhost");
    } catch {
      socket.destroy();
      return;
    }

    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  };

  const handleConnection = async (ws: WebSocket, request: IncomingMessage): Promise<void> => {
    ws.on("error", () => {
      // Errors on individual sockets are handled via close/terminate.
    });

    let url: URL;
    try {
      url = new URL(request.url ?? "/", "http://localhost");
    } catch {
      ws.close(1008, "Invalid WebSocket URL");
      return;
    }

    const parsedMatchId = matchIdSchema.safeParse(url.searchParams.get("matchId"));
    if (!parsedMatchId.success) {
      ws.close(1008, "Valid matchId query parameter is required");
      return;
    }
    const matchId = parsedMatchId.data;

    let since: number | null = null;
    if (url.searchParams.has("since")) {
      const parsedSince = sinceSchema.safeParse(url.searchParams.get("since"));
      if (!parsedSince.success) {
        ws.close(1008, "since must be a non-negative integer");
        return;
      }
      since = parsedSince.data;
    }

    if (since === null) {
      let exists: boolean;
      try {
        exists = await ballService.hasMatch(matchId);
      } catch (error: unknown) {
        console.error("WebSocket match lookup failed", error);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1011, "Match lookup failed");
        }
        return;
      }

      if (!exists) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1008, "Unknown match");
        }
        return;
      }

      if (ws.readyState !== WebSocket.OPEN) {
        return;
      }
      hub.addClient(matchId, ws, { replaying: false });
      return;
    }

    // Add client synchronously as replaying before querying so no live ball can slip through.
    const client = hub.addClient(matchId, ws, { replaying: true, initialSince: since });
    let balls;
    try {
      balls = await ballService.getBallsSince(matchId, since);
    } catch (error: unknown) {
      hub.removeClient(client);
      if (error instanceof AppError && error.statusCode === 404) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1008, "Unknown match");
        }
        return;
      }
      console.error("WebSocket replay query failed", error);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, "Replay failed");
      }
      return;
    }

    await hub.replayAndFinish(client, balls, since);
  };

  server.on("upgrade", onUpgrade);
  wss.on("connection", (ws, request) => {
    void handleConnection(ws, request);
  });

  const close = (code = 1012, reason = "Server restarting"): Promise<void> =>
    new Promise((resolve) => {
      server.off("upgrade", onUpgrade);
      hub.closeAll(code, reason);
      wss.close(() => {
        resolve();
      });
    });

  return { wss, hub, close };
}
