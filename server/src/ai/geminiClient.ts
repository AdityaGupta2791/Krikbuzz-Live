import { GoogleGenAI } from "@google/genai";

export type GeminiPriority = "moderation" | "ask" | "commentary" | "summary";

export interface GeminiRequest {
  systemInstruction: string;
  prompt: string;
  priority: GeminiPriority;
  timeoutMs: number;
  responseMimeType?: "application/json" | "text/plain";
  maxOutputTokens?: number;
}

export interface GeminiProvider {
  generate(model: string, request: GeminiRequest): Promise<string>;
}

export interface GeminiClient {
  generate(request: GeminiRequest): Promise<string>;
}

export interface GeminiClientOptions {
  apiKey: string;
  primaryModel: string;
  fallbackModel: string;
  maxRequestsPerMinute?: number;
  provider?: GeminiProvider;
}

const PRIORITY: Record<GeminiPriority, number> = {
  moderation: 0,
  ask: 1,
  commentary: 2,
  summary: 3,
};

interface QueueTask {
  priority: number;
  sequence: number;
  execute: () => Promise<string>;
  resolve: (value: string) => void;
  reject: (reason: unknown) => void;
}

interface ModelQueue {
  pending: QueueTask[];
  startedAt: number[];
  running: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

export class GeminiRequestQueue {
  private readonly queues = new Map<string, ModelQueue>();
  private nextSequence = 0;

  constructor(
    private readonly maxRequestsPerMinute = 14,
    private readonly now: () => number = Date.now,
  ) {
    if (!Number.isInteger(maxRequestsPerMinute) || maxRequestsPerMinute < 1) {
      throw new Error("Gemini request limit must be a positive integer");
    }
  }

  run(model: string, priority: GeminiPriority, execute: () => Promise<string>): Promise<string> {
    let queue = this.queues.get(model);
    if (!queue) {
      queue = { pending: [], startedAt: [], running: false, timer: null };
      this.queues.set(model, queue);
    }

    return new Promise<string>((resolve, reject) => {
      queue.pending.push({
        priority: PRIORITY[priority],
        sequence: this.nextSequence,
        execute,
        resolve,
        reject,
      });
      this.nextSequence += 1;
      this.pump(model, queue);
    });
  }

  private pump(model: string, queue: ModelQueue): void {
    if (queue.running || queue.timer !== null || queue.pending.length === 0) {
      return;
    }

    const now = this.now();
    queue.startedAt = queue.startedAt.filter((startedAt) => startedAt > now - 60_000);
    if (queue.startedAt.length >= this.maxRequestsPerMinute) {
      const firstAvailableAt = (queue.startedAt[0] ?? now) + 60_000;
      queue.timer = setTimeout(() => {
        queue.timer = null;
        this.pump(model, queue);
      }, Math.max(1, firstAvailableAt - now));
      return;
    }

    queue.pending.sort((left, right) => left.priority - right.priority || left.sequence - right.sequence);
    const task = queue.pending.shift();
    if (!task) {
      return;
    }

    queue.startedAt.push(now);
    queue.running = true;
    void task.execute().then(task.resolve, task.reject).finally(() => {
      queue.running = false;
      this.pump(model, queue);
    });
  }
}

export class GoogleGeminiProvider implements GeminiProvider {
  private readonly client: GoogleGenAI;

  constructor(apiKey: string) {
    this.client = new GoogleGenAI({ apiKey });
  }

  async generate(model: string, request: GeminiRequest): Promise<string> {
    const response = await this.client.models.generateContent({
      model,
      contents: request.prompt,
      config: {
        systemInstruction: request.systemInstruction,
        temperature: 0,
        ...(request.responseMimeType ? { responseMimeType: request.responseMimeType } : {}),
        ...(request.maxOutputTokens ? { maxOutputTokens: request.maxOutputTokens } : {}),
        httpOptions: {
          timeout: request.timeoutMs,
          retryOptions: { attempts: 1 },
        },
      },
    });
    const text = response.text?.trim();
    if (!text) {
      throw new Error("Gemini returned an empty response");
    }
    return text;
  }
}

export class GeminiNotConfiguredError extends Error {
  constructor() {
    super("Gemini is not configured");
    this.name = "GeminiNotConfiguredError";
  }
}

function statusCodeOf(error: unknown): number | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  if ("status" in error && typeof error.status === "number") {
    return error.status;
  }
  if ("statusCode" in error && typeof error.statusCode === "number") {
    return error.statusCode;
  }
  return null;
}

function codeOf(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return null;
  }
  return typeof error.code === "string" ? error.code.toUpperCase() : null;
}

function isTransientFailure(error: unknown, depth = 0): boolean {
  if (depth > 2) {
    return false;
  }
  const status = statusCodeOf(error);
  if (status !== null && (status === 408 || status === 429 || status >= 500)) {
    return true;
  }
  const code = codeOf(error);
  if (code && /TIMEOUT|TIMEDOUT|ECONNRESET|ECONNREFUSED|ECONNABORTED|UND_ERR_ABORTED/.test(code)) {
    return true;
  }
  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") {
      return true;
    }
    if (/timed? ?out|fetch failed|network error/i.test(error.message)) {
      return true;
    }
    if ("cause" in error && error.cause !== error) {
      return isTransientFailure(error.cause, depth + 1);
    }
  }
  return false;
}

function shouldTryFallback(error: unknown, priority: GeminiPriority): boolean {
  if (priority === "moderation") {
    const status = statusCodeOf(error);
    return status === 429 || (status !== null && status >= 500 && status < 600);
  }

  return isTransientFailure(error);
}

export function createGeminiClient(options: GeminiClientOptions): GeminiClient {
  const apiKey = options.apiKey.trim();
  const primaryModel = options.primaryModel.trim();
  const fallbackModel = options.fallbackModel.trim();
  const queue = new GeminiRequestQueue(options.maxRequestsPerMinute ?? 14);
  const provider = options.provider ?? (apiKey ? new GoogleGeminiProvider(apiKey) : null);

  return {
    async generate(request): Promise<string> {
      if (!apiKey || !provider) {
        throw new GeminiNotConfiguredError();
      }

      const startedAt = Date.now();
      try {
        const text = await queue.run(primaryModel, request.priority, () => provider.generate(primaryModel, request));
        console.info("[gemini] request completed", {
          model: primaryModel,
          priority: request.priority,
          durationMs: Date.now() - startedAt,
        });
        return text;
      } catch (primaryError: unknown) {
        console.warn("[gemini] request failed", {
          model: primaryModel,
          priority: request.priority,
          status: statusCodeOf(primaryError),
        });
        if (!fallbackModel || fallbackModel === primaryModel || !shouldTryFallback(primaryError, request.priority)) {
          throw primaryError;
        }

        const fallbackStartedAt = Date.now();
        try {
          const text = await queue.run(fallbackModel, request.priority, () => provider.generate(fallbackModel, request));
          console.info("[gemini] fallback request completed", {
            model: fallbackModel,
            priority: request.priority,
            durationMs: Date.now() - fallbackStartedAt,
          });
          return text;
        } catch (fallbackError: unknown) {
          console.warn("[gemini] fallback request failed", {
            model: fallbackModel,
            priority: request.priority,
            status: statusCodeOf(fallbackError),
          });
          throw fallbackError;
        }
      }
    },
  };
}
