import WebSocket from "ws";
import type { BallMessage } from "../cricket/types.js";
import type { EventBus, MatchEvent } from "./eventBus.js";

export const REPLAY_CHUNK_SIZE = 200;
export const MAX_BUFFERED_BYTES = 1024 * 1024;
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;

interface BufferedEvent {
  seq: number | null;
  serialized: string;
}

export interface HubClient {
  readonly ws: WebSocket;
  readonly matchId: string;
  replaying: boolean;
  isAlive: boolean;
  lastSentSeq: number;
  readonly buffer: BufferedEvent[];
}

export interface AddClientOptions {
  replaying: boolean;
  initialSince?: number;
}

export interface WsHubOptions {
  heartbeatIntervalMs?: number;
  maxBufferedBytes?: number;
  chunkSize?: number;
}

export class WsHub {
  private readonly clientsByMatch = new Map<string, Set<HubClient>>();
  private readonly subscriptionsByMatch = new Map<string, () => void>();
  private readonly heartbeatIntervalMs: number;
  private readonly maxBufferedBytes: number;
  private readonly chunkSize: number;
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly eventBus: EventBus,
    options: WsHubOptions = {},
  ) {
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
    this.maxBufferedBytes = options.maxBufferedBytes ?? MAX_BUFFERED_BYTES;
    this.chunkSize = options.chunkSize ?? REPLAY_CHUNK_SIZE;
  }

  addClient(matchId: string, ws: WebSocket, options: AddClientOptions): HubClient {
    const client: HubClient = {
      ws,
      matchId,
      replaying: options.replaying,
      isAlive: true,
      lastSentSeq: options.initialSince ?? 0,
      buffer: [],
    };

    let clients = this.clientsByMatch.get(matchId);
    if (!clients) {
      clients = new Set();
      this.clientsByMatch.set(matchId, clients);
      const unsubscribe = this.eventBus.subscribe(matchId, (event) => {
        this.broadcast(event);
      });
      this.subscriptionsByMatch.set(matchId, unsubscribe);
    }
    clients.add(client);

    ws.on("pong", () => {
      client.isAlive = true;
    });
    ws.on("close", () => {
      this.removeClient(client);
    });

    return client;
  }

  removeClient(client: HubClient): void {
    const clients = this.clientsByMatch.get(client.matchId);
    if (!clients) {
      return;
    }

    clients.delete(client);
    client.buffer.length = 0;

    if (clients.size === 0) {
      this.clientsByMatch.delete(client.matchId);
      const unsubscribe = this.subscriptionsByMatch.get(client.matchId);
      if (unsubscribe) {
        unsubscribe();
        this.subscriptionsByMatch.delete(client.matchId);
      }
    }
  }

  isRegistered(client: HubClient): boolean {
    return this.clientsByMatch.get(client.matchId)?.has(client) ?? false;
  }

  getClientCount(matchId?: string): number {
    if (matchId !== undefined) {
      return this.clientsByMatch.get(matchId)?.size ?? 0;
    }

    let total = 0;
    for (const clients of this.clientsByMatch.values()) {
      total += clients.size;
    }
    return total;
  }

  broadcast(event: MatchEvent): void {
    const clients = this.clientsByMatch.get(event.matchId);
    if (!clients || clients.size === 0) {
      return;
    }

    const serialized = JSON.stringify(event);
    const seq = event.type === "ball" ? event.seq : null;

    for (const client of [...clients]) {
      if (client.replaying) {
        client.buffer.push({ seq, serialized });
        continue;
      }
      this.sendRaw(client, serialized);
    }
  }

  async replayAndFinish(
    client: HubClient,
    balls: BallMessage[],
    sinceSeq: number,
  ): Promise<void> {
    let lastSent = sinceSeq;

    for (let index = 0; index < balls.length; index += this.chunkSize) {
      if (!this.isRegistered(client) || client.ws.readyState !== WebSocket.OPEN) {
        return;
      }

      const end = Math.min(index + this.chunkSize, balls.length);
      for (let cursor = index; cursor < end; cursor += 1) {
        const ball = balls[cursor];
        if (!ball || ball.seq <= lastSent) {
          continue;
        }
        if (!this.sendRaw(client, JSON.stringify(ball))) {
          return;
        }
        lastSent = ball.seq;
      }

      if (end < balls.length) {
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      }
    }

    if (!this.isRegistered(client) || client.ws.readyState !== WebSocket.OPEN) {
      return;
    }

    // Flush buffered live events and clear replaying synchronously (no await between).
    client.lastSentSeq = lastSent;
    for (const item of client.buffer) {
      if (item.seq !== null && item.seq <= client.lastSentSeq) {
        continue;
      }
      if (!this.sendRaw(client, item.serialized)) {
        return;
      }
      if (item.seq !== null) {
        client.lastSentSeq = item.seq;
      }
    }
    client.buffer.length = 0;
    client.replaying = false;
  }

  startHeartbeat(): void {
    if (this.heartbeatTimer) {
      return;
    }
    this.heartbeatTimer = setInterval(() => {
      for (const clients of [...this.clientsByMatch.values()]) {
        for (const client of [...clients]) {
          if (!client.isAlive) {
            this.removeClient(client);
            client.ws.terminate();
            continue;
          }
          client.isAlive = false;
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        }
      }
    }, this.heartbeatIntervalMs);
    this.heartbeatTimer.unref();
  }

  stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  closeAll(code: number, reason: string): void {
    this.stopHeartbeat();

    for (const unsubscribe of this.subscriptionsByMatch.values()) {
      unsubscribe();
    }
    this.subscriptionsByMatch.clear();

    const allClients: HubClient[] = [];
    for (const clients of this.clientsByMatch.values()) {
      for (const client of clients) {
        allClients.push(client);
      }
    }
    this.clientsByMatch.clear();

    for (const client of allClients) {
      client.buffer.length = 0;
      if (
        client.ws.readyState === WebSocket.OPEN ||
        client.ws.readyState === WebSocket.CONNECTING
      ) {
        client.ws.close(code, reason);
      }
    }
  }

  private sendRaw(client: HubClient, serialized: string): boolean {
    if (client.ws.readyState !== WebSocket.OPEN) {
      this.removeClient(client);
      return false;
    }
    if (client.ws.bufferedAmount > this.maxBufferedBytes) {
      this.removeClient(client);
      client.ws.terminate();
      return false;
    }
    client.ws.send(serialized);
    return true;
  }
}
