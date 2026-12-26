import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatModerationService, isLocallyBlocked, normalizeChatText } from "../src/ai/chatModeration.js";
import {
  createGeminiClient,
  GeminiRequestQueue,
  type GeminiProvider,
} from "../src/ai/geminiClient.js";
import { SlidingWindowRateLimiter } from "../src/ai/rateLimiter.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Gemini request queue and fallback", () => {
  it("keeps each model under its sliding request limit and schedules higher priorities first", async () => {
    vi.useFakeTimers();
    const queue = new GeminiRequestQueue(1);
    const started: string[] = [];
    let releaseFirst: ((value: string) => void) | undefined;

    const first = queue.run("model-a", "summary", () => {
      started.push("first");
      return new Promise<string>((resolve) => {
        releaseFirst = resolve;
      });
    });
    const low = queue.run("model-a", "summary", async () => {
      started.push("summary");
      return "summary";
    });
    const high = queue.run("model-a", "moderation", async () => {
      started.push("moderation");
      return "moderation";
    });

    expect(releaseFirst).toBeTypeOf("function");
    releaseFirst?.("first");
    await first;
    await Promise.resolve();
    expect(started).toEqual(["first"]);

    await vi.advanceTimersByTimeAsync(120_000);
    await Promise.all([low, high]);
    expect(started).toEqual(["first", "moderation", "summary"]);
  });

  it.each([429, 500, 503])("tries the fallback model once after a moderation %i response", async (status) => {
    const calls: string[] = [];
    const provider: GeminiProvider = {
      async generate(model) {
        calls.push(model);
        if (model === "primary") {
          throw Object.assign(new Error("unavailable"), { status });
        }
        return "fallback response";
      },
    };
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const client = createGeminiClient({
      apiKey: "test-key",
      primaryModel: "primary",
      fallbackModel: "fallback",
      provider,
    });
    const result = await client.generate({
      systemInstruction: "test",
      prompt: "test",
      priority: "moderation",
      timeoutMs: 50,
    });

    expect(result).toBe("fallback response");
    expect(calls).toEqual(["primary", "fallback"]);
  });

  it("does not try the moderation fallback model after a timeout", async () => {
    const calls: string[] = [];
    const provider: GeminiProvider = {
      async generate(model) {
        calls.push(model);
        throw Object.assign(new Error("request timed out"), { status: 408 });
      },
    };
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const moderator = new ChatModerationService(createGeminiClient({
      apiKey: "test-key",
      primaryModel: "primary",
      fallbackModel: "fallback",
      provider,
    }));

    await expect(moderator.isAllowed("Good yorker, well bowled")).resolves.toBe(true);
    expect(calls).toEqual(["primary"]);
  });

  it("does not retry permanent key errors on the fallback model", async () => {
    const calls: string[] = [];
    const provider: GeminiProvider = {
      async generate(model) {
        calls.push(model);
        throw Object.assign(new Error("invalid key"), { status: 401 });
      },
    };
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const client = createGeminiClient({
      apiKey: "invalid-key",
      primaryModel: "primary",
      fallbackModel: "fallback",
      provider,
    });
    await expect(client.generate({
      systemInstruction: "test",
      prompt: "test",
      priority: "moderation",
      timeoutMs: 50,
    })).rejects.toThrow("invalid key");
    expect(calls).toEqual(["primary"]);
  });
});

describe("local and AI chat moderation", () => {
  it("normalizes common obfuscation and catches English and Hinglish abuse", () => {
    expect(normalizeChatText("Fuuuuuck")).toBe("fuuck");
    expect(isLocallyBlocked("What a f.u.c.k.ing shot")).toBe(true);
    expect(isLocallyBlocked("Tu bahut chutiya hai")).toBe(true);
    expect(isLocallyBlocked("madar ch0d")).toBe(true);
  });

  it.each([
    "you are a fucking idiot",
    "fucked",
    "shitty",
    "you bitches",
    "f.u.c.k.i.n.g idiot",
    "Bhenchodd, kya bakwas hai",
    "Bhosadike",
    "Madarchodi",
    "Chutiye",
    "Ganduu",
  ])("locally blocks abusive English and Hinglish variants: %s", (text) => {
    expect(isLocallyBlocked(text)).toBe(true);
  });

  it.each([
    "What a killer yorker, he got smashed",
    "Classic cover drive from the opener",
    "The assistant coach changed the field",
    "Bhai, kya shot tha! Mast batting",
    "That was a bloody good over",
  ])("allows ordinary words and cricket banter: %s", (text) => {
    expect(isLocallyBlocked(text)).toBe(false);
  });

  it("allows normal cricket banter after Gemini classification", async () => {
    const generate = vi.fn(async () => JSON.stringify({ allow: true }));
    const moderator = new ChatModerationService({ generate });

    await expect(moderator.isAllowed("What a killer yorker, he got smashed")).resolves.toBe(true);
    expect(generate).toHaveBeenCalledOnce();
    expect(generate.mock.calls[0]?.[0]).toMatchObject({
      priority: "moderation",
      timeoutMs: 10_000,
      responseMimeType: "application/json",
    });
  });

  it("blocks local abuse and allows clean cricket banter when Gemini is unavailable", async () => {
    const generate = vi.fn(async () => {
      throw Object.assign(new Error("invalid key"), { status: 401 });
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const moderator = new ChatModerationService({ generate });

    for (const text of ["you are a fucking idiot", "fucked", "shitty", "you bitches", "bhenchodd"]) {
      await expect(moderator.isAllowed(text)).resolves.toBe(false);
    }
    for (const text of ["What a killer yorker, he got smashed", "Classic cover drive", "Mast batting, bhai"]) {
      await expect(moderator.isAllowed(text)).resolves.toBe(true);
    }
    expect(generate).toHaveBeenCalledTimes(3);
  });

  it("uses a per-key sliding window and counts rejected attempts", () => {
    let now = 1_000;
    const limiter = new SlidingWindowRateLimiter({
      limit: 5,
      windowMs: 10_000,
      now: () => now,
    });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(limiter.consume("fan-a")).toBe(true);
    }
    expect(limiter.consume("fan-a")).toBe(false);
    expect(limiter.consume("fan-a")).toBe(false);
    expect(limiter.consume("fan-b")).toBe(true);
    now += 10_001;
    expect(limiter.consume("fan-a")).toBe(true);
  });
});
