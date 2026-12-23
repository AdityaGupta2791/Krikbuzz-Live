export type UserRole = "fan" | "admin";

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface StoredUser extends PublicUser {
  passwordHash: string;
}

export interface AuthenticatedUser {
  id: string;
  role: UserRole;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}
