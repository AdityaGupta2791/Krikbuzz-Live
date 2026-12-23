import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { AuthResponse, PublicUser, StoredUser } from "../auth/types.js";
import { AppError } from "../errors/appError.js";
import type { NewUserRecord, UserRepository } from "../repositories/userRepository.js";

const passwordHashRounds = 10;

function bcryptInput(password: string): string {
  // bcrypt uses at most 72 input bytes; prehashing preserves longer passwords.
  return createHash("sha256").update(password, "utf8").digest("base64url");
}

function publicUserFromStored(user: StoredUser): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

function nameFromEmail(email: string): string {
  return email.slice(0, email.indexOf("@"));
}

export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly jwtSecret: string,
  ) {}

  async signup(input: Pick<NewUserRecord, "email" | "name"> & { password: string }): Promise<AuthResponse> {
    const passwordHash = await bcrypt.hash(bcryptInput(input.password), passwordHashRounds);
    const user = await this.users.createFan({
      email: input.email,
      name: input.name,
      passwordHash,
    });
    return { token: this.createToken(user), user };
  }

  async login(input: Pick<NewUserRecord, "email"> & { password: string }): Promise<AuthResponse> {
    const storedUser = await this.users.findByEmail(input.email);
    if (!storedUser || !(await bcrypt.compare(bcryptInput(input.password), storedUser.passwordHash))) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
    }

    const user = publicUserFromStored(storedUser);
    return { token: this.createToken(user), user };
  }

  async seedAdmin(email: string, password: string): Promise<void> {
    const passwordHash = await bcrypt.hash(bcryptInput(password), passwordHashRounds);
    await this.users.upsertAdmin({
      email,
      name: nameFromEmail(email),
      passwordHash,
    });
  }

  private createToken(user: PublicUser): string {
    return jwt.sign({ role: user.role }, this.jwtSecret, {
      algorithm: "HS256",
      subject: user.id,
      expiresIn: "7d",
    });
  }
}
