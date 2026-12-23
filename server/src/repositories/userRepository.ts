import { AppError } from "../errors/appError.js";
import type { PublicUser, StoredUser, UserRole } from "../auth/types.js";

export interface NewUserRecord {
  email: string;
  name: string;
  passwordHash: string;
}

export interface UserRepository {
  findByEmail(email: string): Promise<StoredUser | null>;
  createFan(input: NewUserRecord): Promise<PublicUser>;
  upsertAdmin(input: NewUserRecord): Promise<void>;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: UserRole;
}

function toStoredUser(row: UserRow): StoredUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    passwordHash: row.password_hash,
    role: row.role,
  };
}

function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

export class PostgresUserRepository implements UserRepository {
  constructor(private readonly pool: import("pg").Pool) {}

  async findByEmail(email: string): Promise<StoredUser | null> {
    const result = await this.pool.query<UserRow>(
      `SELECT id, email, name, password_hash, role
       FROM users
       WHERE email = $1`,
      [email],
    );
    const row = result.rows[0];
    return row ? toStoredUser(row) : null;
  }

  async createFan(input: NewUserRecord): Promise<PublicUser> {
    try {
      const result = await this.pool.query<UserRow>(
        `INSERT INTO users (email, name, password_hash, role)
         VALUES ($1, $2, $3, 'fan')
         RETURNING id, email, name, password_hash, role`,
        [input.email, input.name, input.passwordHash],
      );
      const row = result.rows[0];
      if (!row) {
        throw new Error("User insert did not return a row");
      }
      return toPublicUser(toStoredUser(row));
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists");
      }
      throw error;
    }
  }

  async upsertAdmin(input: NewUserRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO users (email, name, password_hash, role)
       VALUES ($1, $2, $3, 'admin')
       ON CONFLICT (email) DO UPDATE
       SET name = EXCLUDED.name,
           password_hash = EXCLUDED.password_hash,
           role = 'admin'`,
      [input.email, input.name, input.passwordHash],
    );
  }
}
