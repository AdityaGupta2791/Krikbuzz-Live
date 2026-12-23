import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { AuthResponse, PublicUser, StoredUser } from "../src/auth/types.js";
import { createApp } from "../src/app.js";
import { AuthController } from "../src/controllers/authController.js";
import { AppError } from "../src/errors/appError.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { requireAuth, requireRole } from "../src/middleware/auth.js";
import type { NewUserRecord, UserRepository } from "../src/repositories/userRepository.js";
import { AuthService } from "../src/services/authService.js";

const jwtSecret = "module-one-test-secret-with-at-least-thirty-two-characters";

class MemoryUserRepository implements UserRepository {
  private readonly usersByEmail = new Map<string, StoredUser>();

  async findByEmail(email: string): Promise<StoredUser | null> {
    return this.usersByEmail.get(email) ?? null;
  }

  async createFan(input: NewUserRecord): Promise<PublicUser> {
    if (this.usersByEmail.has(input.email)) {
      throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists");
    }

    const user: StoredUser = {
      ...input,
      id: randomUUID(),
      role: "fan",
    };
    this.usersByEmail.set(user.email, user);
    return this.toPublicUser(user);
  }

  async upsertAdmin(input: NewUserRecord): Promise<void> {
    const user: StoredUser = {
      ...input,
      id: this.usersByEmail.get(input.email)?.id ?? randomUUID(),
      role: "admin",
    };
    this.usersByEmail.set(user.email, user);
  }

  private toPublicUser(user: StoredUser): PublicUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
  }
}

interface AuthTestContext {
  app: express.Express;
  auth: AuthService;
}

function createAuthTestContext(): AuthTestContext {
  const auth = new AuthService(new MemoryUserRepository(), jwtSecret);
  const controller = new AuthController(auth);
  return {
    app: createApp({ authController: controller }),
    auth,
  };
}

function createAdminProbeApp(): express.Express {
  const app = express();
  app.get(
    "/admin",
    requireAuth(jwtSecret),
    requireRole("admin"),
    (_request, response) => {
      response.status(200).json({ allowed: true });
    },
  );
  app.use(errorHandler);
  return app;
}

describe("authentication contract", () => {
  it("signs up fans even when the request includes an admin role", async () => {
    const { app } = createAuthTestContext();
    const response = await request(app).post("/api/auth/signup").send({
      email: "FAN@EXAMPLE.COM",
      password: "secret123",
      name: "Match Fan",
      role: "admin",
    });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      token: expect.any(String),
      user: {
        email: "fan@example.com",
        name: "Match Fan",
        role: "fan",
      },
    });
    expect(response.body.user).not.toHaveProperty("passwordHash");
    expect(response.body.user).not.toHaveProperty("password_hash");
  });

  it("returns 409 for a duplicate email", async () => {
    const { app } = createAuthTestContext();
    const input = { email: "fan@example.com", password: "secret123", name: "Match Fan" };
    await request(app).post("/api/auth/signup").send(input).expect(201);

    const response = await request(app).post("/api/auth/signup").send(input);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("EMAIL_EXISTS");
  });

  it("logs in with the submitted password and returns 401 for a wrong password", async () => {
    const { app } = createAuthTestContext();
    await request(app)
      .post("/api/auth/signup")
      .send({ email: "fan@example.com", password: "secret123", name: "Match Fan" })
      .expect(201);

    const loginResponse = await request(app)
      .post("/api/auth/login")
      .send({ email: "FAN@example.com", password: "secret123" });
    expect(loginResponse.status).toBe(200);
    expect(loginResponse.body.user.role).toBe("fan");
    expect(loginResponse.body.user).not.toHaveProperty("passwordHash");

    const wrongPassword = await request(app)
      .post("/api/auth/login")
      .send({ email: "fan@example.com", password: "badpass" });
    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.body.error.code).toBe("INVALID_CREDENTIALS");
  });

  it("validates request bodies with a 400 response", async () => {
    const { app } = createAuthTestContext();
    const response = await request(app)
      .post("/api/auth/signup")
      .send({ email: "not-an-email", password: "short", name: " " });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_INPUT");
  });

  it("can verify passwords longer than bcrypt's native input limit", async () => {
    const { app } = createAuthTestContext();
    const password = "long-password-".repeat(10);
    await request(app)
      .post("/api/auth/signup")
      .send({ email: "long@example.com", password, name: "Long Password" })
      .expect(201);

    const response = await request(app)
      .post("/api/auth/login")
      .send({ email: "long@example.com", password });
    expect(response.status).toBe(200);
  });

  it("rejects missing and invalid tokens and blocks fans from admin routes", async () => {
    const { app, auth } = createAuthTestContext();
    const signupResponse = await request(app)
      .post("/api/auth/signup")
      .send({ email: "fan@example.com", password: "secret123", name: "Match Fan" });
    const fanSession = signupResponse.body as AuthResponse;
    const adminProbe = createAdminProbeApp();

    await request(adminProbe).get("/admin").expect(401);
    await request(adminProbe).get("/admin").set("Authorization", "Bearer invalid-token").expect(401);
    await request(adminProbe)
      .get("/admin")
      .set("Authorization", `Bearer ${fanSession.token}`)
      .expect(403);

    await auth.seedAdmin("admin@example.com", "adminpass1");
    const adminLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: "admin@example.com", password: "adminpass1" });
    expect(adminLogin.status).toBe(200);
    const adminSession = adminLogin.body as AuthResponse;
    const allowed = await request(adminProbe)
      .get("/admin")
      .set("Authorization", `Bearer ${adminSession.token}`);
    expect(allowed.status).toBe(200);
  });
});
