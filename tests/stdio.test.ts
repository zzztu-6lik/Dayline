import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { addDays, dayKeyOf } from "../src/shared/datetime.ts";

it("discovers MCP tools and reads a Sunday write through stdio", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "dayline-stdio-"));
  const client = new Client({ name: "desktop-test", version: "1" });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [resolve("src/mcp/stdio.ts")],
      cwd,
      env: { DAYLINE_DB: join(cwd, "test.db"), DAYLINE_JOURNAL: cwd, TZ: Intl.DateTimeFormat().resolvedOptions().timeZone },
    }));
    const { tools } = await client.listTools();
    expect(tools.map(t => t.name)).toContain("dayline_week");
    const now = new Date();
    const date = dayKeyOf(addDays(now.getTime(), 7 + (7 - now.getDay()) % 7));
    const added = await client.callTool({
      name: "dayline_add_event", arguments: { date: "下周日", start: "09:00", title: "周日考试", remind_before: 0 },
    });
    expect(added.isError).toBeFalsy();
    expect(JSON.stringify(added.content)).toContain(date);
    const invalid = await client.callTool({
      name: "dayline_add_event", arguments: { date: "2026-02-30", title: "无效日期" },
    });
    expect(invalid.isError).toBe(true);
    for (const content of ["学习事务", "验证回滚"]) {
      const note = await client.callTool({ name: "dayline_journal", arguments: { content, source: "test" } });
      expect(note.isError).toBeFalsy();
    }
    const journal = readFileSync(join(cwd, dayKeyOf(now.getTime()) + ".md"), "utf8");
    expect(journal).toContain("学习事务");
    expect(journal).toContain("验证回滚");
    const week = await client.callTool({ name: "dayline_week", arguments: { week: "next" } });
    expect(JSON.stringify(week.content)).toContain("周日考试");
    expect(JSON.stringify(week.content)).toContain("共 1 件事");
    const second = await client.callTool({
      name: "dayline_add_event", arguments: { date: "下周五", title: "校庆", all_day: true, notes: "通信学院" },
    });
    expect(second.isError).toBeFalsy();
    const db = new DatabaseSync(join(cwd, "test.db"), { readOnly: true });
    try {
      const events = Array.from({ length: 4 }, (_, i) => ({
        date: `2040-01-0${i + 1}`, start: "12:00", title: "午餐",
      }));
      const batch = await client.callTool({
        name: "dayline_add_events",
        arguments: { events: [...events, { ...events[0], title: "游泳" }, { title: "未处理" }] },
      });
      expect(JSON.stringify(batch.content)).toContain("第 5 条暂停");
      expect(db.prepare("SELECT count(*) AS n FROM events WHERE title='午餐'").get()).toMatchObject({ n: 4 });
      expect(db.prepare("SELECT id FROM events WHERE title IN ('未处理','游泳')").get()).toBeUndefined();
      expect(db.prepare("SELECT remind_before_min FROM events WHERE title='周日考试'").get())
        .toMatchObject({ remind_before_min: 0 });
      expect(db.prepare("SELECT all_day, notes FROM events WHERE title='校庆'").get())
        .toMatchObject({ all_day: 1, notes: "通信学院" });
    } finally {
      db.close();
    }
  } finally {
    await client.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}, 15000);
