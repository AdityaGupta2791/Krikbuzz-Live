import { fileURLToPath } from "node:url";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

const clientSourceDirectory = fileURLToPath(new URL("../../client/", import.meta.url));

describe("GET /api/health", () => {
  it("returns the fixed health contract without a database call", async () => {
    const response = await request(createApp()).get("/api/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });

  it("serves the frontend shell at the root URL", async () => {
    const response = await request(createApp({ clientDistPath: clientSourceDirectory })).get("/");

    expect(response.status).toBe(200);
    expect(response.text).toContain("Krikbuzz Live | Match Centre");
  });
});
