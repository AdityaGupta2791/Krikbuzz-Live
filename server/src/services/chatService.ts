import type { ChatModerator } from "../ai/chatModeration.js";
import type { SlidingWindowRateLimiter } from "../ai/rateLimiter.js";
import { AppError } from "../errors/appError.js";
import type { EventBus } from "../realtime/eventBus.js";
import type { ChatMessage, ChatRepository } from "../repositories/chatRepository.js";

const CHAT_HISTORY_LIMIT = 50;

export class ChatService {
  constructor(
    private readonly repository: ChatRepository,
    private readonly eventBus: EventBus,
    private readonly moderator: ChatModerator,
    private readonly limiter: SlidingWindowRateLimiter,
  ) {}

  getRecentMessages(matchId: string): Promise<ChatMessage[]> {
    return this.repository.getRecentMessages(matchId, CHAT_HISTORY_LIMIT);
  }

  async postMessage(matchId: string, userId: string, text: string): Promise<ChatMessage> {
    if (!this.limiter.consume(userId)) {
      throw new AppError(429, "RATE_LIMITED", "You can send up to 5 messages every 10 seconds");
    }

    if (!(await this.moderator.isAllowed(text))) {
      throw new AppError(422, "MESSAGE_BLOCKED", "This message cannot be posted");
    }

    const message = await this.repository.createMessage(matchId, userId, text);
    await this.eventBus.publish({
      type: "chat",
      matchId,
      message,
    });
    return message;
  }
}
