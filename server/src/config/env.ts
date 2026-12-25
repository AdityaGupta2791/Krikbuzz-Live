import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATABASE_URL: z
    .string()
    .url()
    .refine((value) => value.startsWith("postgres://") || value.startsWith("postgresql://"), {
      message: "must be a PostgreSQL connection URL",
    }),
  JWT_SECRET: z.string().min(32),
  ADMIN_EMAIL: z.string().trim().email().toLowerCase(),
  ADMIN_PASSWORD: z.string().min(6),
  SIMULATOR_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  BALL_INTERVAL_MS: z.coerce.number().int().min(100).max(60_000).default(2500),
  BALL_RETENTION_HOURS: z.coerce.number().int().min(1).max(168).default(2),
  GEMINI_API_KEY: z.string().trim().default(""),
  GEMINI_MODEL_PRIMARY: z.string().trim().min(1).default("gemini-3.5-flash-lite"),
  GEMINI_MODEL_FALLBACK: z.string().trim().min(1).default("gemini-3.1-flash-lite"),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "environment"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return result.data;
}
