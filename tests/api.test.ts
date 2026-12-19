import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApi } from "../src/server/api.ts";
import { resetDbForTests } from "../src/server/db.ts";

let dir: string;
beforeEach(() => {
  resetDbForTests();
  dir = mkdtempSync(join(tmpdir(), "dayline-api-"));
  vi.stubEnv("DAYLINE_DB", join(dir, "test.db"));
  vi.stubEnv("DAYLINE_NOTES", join(dir, "notes"));
});
afterEach(() => {
  resetDbForTests();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const app = createApi();
const startMs = new Date(2030, 5, 3, 10).getTime();
const draft = { title: "阅读论文", startMs, endMs: startMs + 3600000 };
const range = `/api/events?from=${startMs}&to=${draft.endMs}`;

async function request(path: string, method = "GET", body?: object, status = 200) {
  const res = await app.request(path, {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  expect(res.status).toBe(status);
  return res.json();
}

it("creates, edits, lists and deletes an event", async () => {
  const { event } = await request("/api/events", "POST", draft);
  const path = "/api/events/" + event.id;
  await request(path, "PATCH", { status: "done" });
  expect((await request(range)).events).toMatchObject([{ id: event.id, status: "done" }]);
  await request(path, "DELETE");
  expect((await request(range)).events).toEqual([]);
  await request(path, "DELETE", undefined, 404);
});

it.each(["discard", "keep_both", "replace"])("resolves a conflict once with %s", async choice => {
  await request("/api/events", "POST", draft);
  const result = await request("/api/events", "POST", { ...draft, title: "游泳" });
  expect(result.kind).toBe("conflict");
  expect((await request(range)).events).toHaveLength(1);
  const path = "/api/pending/" + result.pendingId + "/resolve";
  await request(path, "POST", { choice });
  await request(path, "POST", { choice }, 409);
  expect((await request("/api/pending")).pending).toEqual([]);
  const titles = (await request(range)).events.map((e: typeof draft) => e.title);
  const expected = choice === "discard" ? [draft.title] : choice === "replace" ? ["游泳"] : ["游泳", draft.title];
  expect(titles.sort()).toEqual(expected.sort());
});
