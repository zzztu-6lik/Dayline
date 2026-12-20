import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApi } from "../src/server/api.ts";
import { runTool } from "../src/server/mcp.ts";
import { resetDbForTests } from "../src/server/db.ts";

let dir: string;
beforeEach(() => {
  resetDbForTests();
  dir = mkdtempSync(join(tmpdir(), "dayline-api-"));
  vi.stubEnv("DAYLINE_DB", join(dir, "test.db"));
  vi.stubEnv("DAYLINE_NOTES", join(dir, "notes"));
});
afterEach(() => {
  vi.useRealTimers();
  resetDbForTests();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const app = createApi();

it("saves a relative reminder across midnight and respects conflicts", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const now = new Date(2030, 5, 3, 23, 55).getTime();
  vi.setSystemTime(now);
  const add = (text: string) => request("/api/quick", "POST", { text });
  expect(await add("10分钟之后提醒我参加ZTR面试")).toMatchObject({ reminder: "00:05" });
  expect((await add("10分钟后提醒我健身")).kinds).toEqual(["conflict"]);
  expect((await request(`/api/events?from=${now}&to=${now + 900000}`)).events)
    .toMatchObject([{ title: "参加ZTR面试", startMs: now + 600000, remindBeforeMin: 0, allDay: false }]);
});

it("parses seconds and minutes countdown text without an LLM", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const now = new Date(2030, 5, 3, 12).getTime();
  vi.setSystemTime(now);
  for (const [text, delay] of [["10秒后提醒我参加ZTR面试", 10000], ["10分钟后提醒我参加ZTR二面", 600000]] as const) {
    const result = await request("/api/quick", "POST", { text });
    expect(result.ok).toBe(true);
    expect(result.reminder).toBe(new Date(now + delay).toTimeString().slice(0, 5));
  }
});

it("includes Sunday through 23:59 but excludes Monday midnight", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 19, 12));
  const midnight = new Date(2026, 11, 28).getTime();
  for (const [title, startMs] of [["Exam", midnight - 60000], ["Breakfast", midnight]] as const) {
    await request("/api/events", "POST", { title, startMs, endMs: startMs + 60000 });
  }
  for (const from of ["2026-12-21", "2026-12-27"]) {
    for (const endpoint of ["range", "events"]) {
      const data = await request(`/api/${endpoint}?from=${from}&to=2026-12-27`);
      expect(data.events).toMatchObject([{ title: "Exam" }]);
      if (endpoint === "range") expect(data.to).toBe("2026-12-27");
    }
    const result = await runTool("dayline_list_events", { from, to: "2026-12-27" });
    expect(result.content[0].text).toContain("Exam");
    expect(result.content[0].text).not.toContain("Breakfast");
  }
  const week = await runTool("dayline_week", { week: "next" });
  expect(week.content[0].text).toContain("Exam");
  expect(week.content[0].text).not.toContain("Breakfast");
});

it("anchors weeks on Monday across New Year, even when today is Sunday", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 0, 3, 12));
  const current = await runTool("dayline_week", { week: "this" });
  const next = await runTool("dayline_week", { week: "next" });
  expect(current.content[0].text).toContain("2026-12-28 到 2027-01-03");
  expect(next.content[0].text).toContain("2027-01-04 到 2027-01-10");
});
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
