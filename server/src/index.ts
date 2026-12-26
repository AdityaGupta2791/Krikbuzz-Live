import { createServer } from "node:http";
import { createApp } from "./app.js";
import { ChatModerationService } from "./ai/chatModeration.js";
import { AskController } from "./controllers/askController.js";
import { InningsSummaryController } from "./controllers/inningsSummaryController.js";
import { CommentaryCache } from "./ai/commentaryCache.js";
import { CommentaryWorker } from "./ai/commentaryWorker.js";
import { createGeminiClient } from "./ai/geminiClient.js";
import { SlidingWindowRateLimiter } from "./ai/rateLimiter.js";
import { loadConfig } from "./config/env.js";
import { AuthController } from "./controllers/authController.js";
import { ChatController } from "./controllers/chatController.js";
import { MatchController } from "./controllers/matchController.js";
import { PredictionController } from "./controllers/predictionController.js";
import { createPool } from "./db/pool.js";
import { runMigrations } from "./db/migrations.js";
import { InMemoryEventBus } from "./realtime/eventBus.js";
import { createWsServer } from "./realtime/wsServer.js";
import { PostgresMatchRepository } from "./repositories/matchRepository.js";
import { PostgresCommentaryRepository } from "./repositories/commentaryRepository.js";
import { PostgresInningsSummaryRepository } from "./repositories/inningsSummaryRepository.js";
import { PostgresChatRepository } from "./repositories/chatRepository.js";
import { PostgresPredictionRepository } from "./repositories/predictionRepository.js";
import { PostgresUserRepository } from "./repositories/userRepository.js";
import { AuthService } from "./services/authService.js";
import { ChatService } from "./services/chatService.js";
import { AskService } from "./services/askService.js";
import { InningsSummaryService } from "./services/inningsSummaryService.js";
import { BallService } from "./services/ballService.js";
import { PredictionService } from "./services/predictionService.js";
import { RetentionJob } from "./simulator/retentionJob.js";
import { DEMO_MATCH_ID, generateDemoScript } from "./simulator/scriptGenerator.js";
import { SimulatorTicker } from "./simulator/ticker.js";

async function startServer(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config);
  const authService = new AuthService(new PostgresUserRepository(pool), config.JWT_SECRET);
  const eventBus = new InMemoryEventBus();
  const script = generateDemoScript();
  const commentaryCache = new CommentaryCache();
  const commentaryRepository = new PostgresCommentaryRepository(pool);
  const matchRepository = new PostgresMatchRepository(pool);
  const predictionService = new PredictionService(
    new PostgresPredictionRepository(pool),
    script.finalOver,
  );
  const geminiClient = createGeminiClient({
    apiKey: config.GEMINI_API_KEY,
    primaryModel: config.GEMINI_MODEL_PRIMARY,
    fallbackModel: config.GEMINI_MODEL_FALLBACK,
  });
  const inningsSummaryService = new InningsSummaryService(
    matchRepository,
    new PostgresInningsSummaryRepository(pool),
    geminiClient,
    eventBus,
  );
  const ballService = new BallService(
    matchRepository,
    eventBus,
    script,
    commentaryCache,
    (event) => {
      void inningsSummaryService.generateForCompletedInnings(
        event.matchId,
        event.cycle,
        event.innings,
      ).catch((error: unknown) => {
        console.warn("Innings summary generation failed", {
          matchId: event.matchId,
          cycle: event.cycle,
          innings: event.innings,
          error: error instanceof Error ? error.name : "UnknownError",
        });
      });
    },
  );
  const commentaryWorker = new CommentaryWorker(
    geminiClient,
    commentaryRepository,
    commentaryCache,
    eventBus,
    script,
    { enabled: config.GEMINI_API_KEY.length > 0, model: config.GEMINI_MODEL_PRIMARY },
  );
  const chatService = new ChatService(
    new PostgresChatRepository(pool),
    eventBus,
    new ChatModerationService(geminiClient),
    new SlidingWindowRateLimiter({ limit: 5, windowMs: 10_000 }),
  );
  const askService = new AskService(
    matchRepository,
    geminiClient,
    new SlidingWindowRateLimiter({ limit: 10, windowMs: 60_000 }),
  );

  try {
    await runMigrations(pool);
    await authService.seedAdmin(config.ADMIN_EMAIL, config.ADMIN_PASSWORD);
    await ballService.ensureDemoMatch();
    await commentaryWorker.loadCache();
    await inningsSummaryService.resumeCompletedInnings(DEMO_MATCH_ID);
  } catch (error: unknown) {
    await pool.end();
    throw error;
  }

  const app = createApp({
    authController: new AuthController(authService),
    askController: new AskController(askService),
    inningsSummaryController: new InningsSummaryController(inningsSummaryService),
    chatController: new ChatController(chatService),
    matchController: new MatchController(ballService),
    predictionController: new PredictionController(predictionService),
    jwtSecret: config.JWT_SECRET,
  });
  const server = createServer(app);
  const wsServer = createWsServer({ server, eventBus, ballService });
  const ticker = new SimulatorTicker(ballService, DEMO_MATCH_ID, config.BALL_INTERVAL_MS);
  const retentionJob = new RetentionJob(ballService, config.BALL_RETENTION_HOURS);

  server.listen(config.PORT, "0.0.0.0", () => {
    console.info(`Krikbuzz Live server listening on port ${config.PORT}`);
    commentaryWorker.start();
    if (config.SIMULATOR_ENABLED) {
      ticker.start();
    }
    retentionJob.start();
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    commentaryWorker.stop();
    retentionJob.stop();
    void Promise.all([ticker.stop(), wsServer.close(1012, "Server restarting")]).finally(() => {
      server.close(() => {
        void pool.end();
      });
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

startServer().catch((error: unknown) => {
  console.error("Krikbuzz Live failed to start", error);
  process.exitCode = 1;
});
