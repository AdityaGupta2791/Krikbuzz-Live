import { z } from "zod";

export const chatMessageSchema = z.object({
  id: z.string().min(1),
  matchId: z.string().min(1),
  userId: z.string().uuid(),
  name: z.string().min(1),
  text: z.string().min(1).max(300),
  createdAt: z.string().datetime(),
});

export const chatEventSchema = z.object({
  type: z.literal("chat"),
  matchId: z.string().min(1),
  message: chatMessageSchema,
});

const chatHistorySchema = z.object({ messages: z.array(chatMessageSchema) });
const sentChatSchema = z.object({ message: chatMessageSchema });

export type ChatMessage = z.infer<typeof chatMessageSchema>;

export class ChatApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ChatApiError";
  }
}

function parseError(payload: unknown): { code: string; message: string } | null {
  if (typeof payload !== "object" || payload === null || !("error" in payload)) {
    return null;
  }
  const error = payload.error;
  if (typeof error !== "object" || error === null) {
    return null;
  }
  return {
    code: "code" in error && typeof error.code === "string" ? error.code : "REQUEST_FAILED",
    message:
      "message" in error && typeof error.message === "string"
        ? error.message
        : "The chat service could not complete the request.",
  };
}

async function requestJson(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(path, init);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const error = parseError(payload);
    throw new ChatApiError(
      response.status,
      error?.code ?? "REQUEST_FAILED",
      error?.message ?? "The chat service could not complete the request.",
    );
  }
  return payload;
}

export async function getChatHistory(matchId: string, signal?: AbortSignal): Promise<ChatMessage[]> {
  const payload = await requestJson(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    signal ? { signal } : {},
  );
  const parsed = chatHistorySchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("The server returned invalid chat history.");
  }
  return parsed.data.messages;
}

export async function postChatMessage(
  matchId: string,
  token: string,
  text: string,
): Promise<ChatMessage> {
  const payload = await requestJson(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ text }),
  });
  const parsed = sentChatSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("The server returned an invalid chat message.");
  }
  return parsed.data.message;
}
