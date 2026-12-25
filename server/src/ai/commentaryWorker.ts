import type { GeminiClient } from "./geminiClient.js";
import {
  commentarySystemInstruction,
  createScriptCommentaryItems,
  isValidCommentaryLine,
  parseCommentaryBatch,
} from "./commentary.js";
import { CommentaryCache, type CachedCommentary } from "./commentaryCache.js";
import type { EventBus } from "../realtime/eventBus.js";
import type { CommentaryRepository } from "../repositories/commentaryRepository.js";
import type { GeneratedScript } from "../simulator/scriptGenerator.js";

export const COMMENTARY_BATCH_SIZE = 20;
export const COMMENTARY_BATCH_INTERVAL_MS = 6_000;
export const COMMENTARY_TIMEOUT_MS = 10_000;

export interface CommentaryWorkerOptions {
  enabled: boolean;
  model: string;
  batchSize?: number;
  batchIntervalMs?: number;
  delay?: (milliseconds: number) => Promise<void>;
}

const defaultDelay = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export class CommentaryWorker {
  private started = false;
  private stopped = false;

  constructor(
    private readonly gemini: GeminiClient,
    private readonly repository: CommentaryRepository,
    private readonly cache: CommentaryCache,
    private readonly eventBus: EventBus,
    private readonly script: GeneratedScript,
    private readonly options: CommentaryWorkerOptions,
  ) {
    if (!Number.isInteger(options.batchSize ?? COMMENTARY_BATCH_SIZE) || (options.batchSize ?? COMMENTARY_BATCH_SIZE) < 1) {
      throw new Error("Commentary batch size must be a positive integer");
    }
  }

  async loadCache(): Promise<void> {
    this.cache.load(await this.repository.getAll());
  }

  start(): void {
    if (this.started || this.stopped || !this.options.enabled) {
      return;
    }
    this.started = true;
    void this.warmCache().catch((error: unknown) => {
      console.warn("AI commentary warm-up stopped; keeping template lines", {
        error: error instanceof Error ? error.name : "UnknownError",
      });
    });
  }

  stop(): void {
    this.stopped = true;
  }

  async warmCache(): Promise<number> {
    if (!this.options.enabled) {
      return 0;
    }

    const uniqueItems = new Map(
      createScriptCommentaryItems(this.script)
        .filter((item) => !this.cache.get(item.key))
        .map((item) => [item.key, item]),
    );
    const items = [...uniqueItems.values()];
    const batchSize = this.options.batchSize ?? COMMENTARY_BATCH_SIZE;
    const batchIntervalMs = this.options.batchIntervalMs ?? COMMENTARY_BATCH_INTERVAL_MS;
    const delay = this.options.delay ?? defaultDelay;
    let savedCount = 0;

    for (let start = 0; start < items.length; start += batchSize) {
      if (this.stopped) {
        break;
      }
      if (start > 0) {
        await delay(batchIntervalMs);
      }
      if (this.stopped) {
        break;
      }
      const batch = items.slice(start, start + batchSize);
      let response: string;
      try {
        response = await this.gemini.generate({
          systemInstruction: commentarySystemInstruction,
          prompt: JSON.stringify({ deliveries: batch.map((item) => item.facts) }),
          priority: "commentary",
          timeoutMs: COMMENTARY_TIMEOUT_MS,
          responseMimeType: "application/json",
          maxOutputTokens: Math.max(256, batch.length * 48),
        });
      } catch (error: unknown) {
        console.warn("AI commentary warm-up stopped; keeping template lines", {
          error: error instanceof Error ? error.name : "UnknownError",
        });
        break;
      }
      if (this.stopped) {
        break;
      }

      const lines = parseCommentaryBatch(response, batch.length);
      if (!lines) {
        console.warn("AI commentary batch returned an invalid response; keeping template lines");
        continue;
      }

      for (const [index, item] of batch.entries()) {
        const body = lines[index];
        if (!body || !isValidCommentaryLine(body, item.facts, this.script.teams)) {
          continue;
        }

        const entry: CachedCommentary = {
          key: item.key,
          body,
          model: this.options.model,
        };
        try {
          await this.repository.save(entry);
          this.cache.set(entry);
          const updatedBalls = await this.repository.updateExistingBalls(entry.key, entry.body);
          for (const ball of updatedBalls) {
            await this.eventBus.publish({
              type: "commentary",
              matchId: ball.matchId,
              ballSeq: ball.seq,
              text: entry.body,
              source: "ai",
            });
          }
          savedCount += 1;
        } catch (error: unknown) {
          console.warn("AI commentary could not be cached; keeping template lines", {
            error: error instanceof Error ? error.name : "UnknownError",
          });
        }
      }
    }

    return savedCount;
  }
}
