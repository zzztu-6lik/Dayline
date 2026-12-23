import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { addDays, dayKeyOf } from "../src/shared/datetime.ts";

it("advertises the same MCP policy in two empty workspaces", async () => {
  const version = JSON.parse(readFileSync("package.json", "utf8")).version;
  const discover = async () => {
    const cwd = mkdtempSync(join(tmpdir(), "dayline-empty-"));
    const client = new Client({ name: "discovery", version: "1" });
    try {
      await client.connect(new StdioClientTransport({
        command: process.execPath, args: [resolve("src/mcp/stdio.ts")], cwd,
        env: { DAYLINE_DB: join(cwd, "test.db") },
      }));
      expect(client.getServerVersion()?.version).toBe(version);
      const instructions = client.getInstructions();
      expect(instructions).toContain("dayline_study_plan");
      const { tools } = await client.listTools();
      expect(tools.find(t => t.name === "dayline_study_plan")?.description).toContain("同步到 Dayline");
      return { instructions, tools };
    } finally {
      await client.close();
      rmSync(cwd, { recursive: true, force: true });
    }
  };
  const first = await discover();
  expect(await discover()).toEqual(first);
}, 15000);

it("discovers MCP tools and reads a Sunday write through stdio", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "dayline-stdio-"));
  const client = new Client({ name: "desktop-test", version: "1" });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [resolve("src/mcp/stdio.ts")],
      cwd,
      env: { DAYLINE_DB: join(cwd, "test.db"), DAYLINE_NOTES: cwd, DAYLINE_JOURNAL: cwd, TZ: Intl.DateTimeFormat().resolvedOptions().timeZone },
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
    const wrongTool = await client.callTool({
      name: "dayline_add_event", arguments: { title: "学习计划", notes: "## 明天\n阅读 MCP" },
    });
    expect(wrongTool.isError).toBe(true);
    expect(JSON.stringify(wrongTool.content)).toContain("dayline_study_plan");
    const summary = "①字段归属校验②迁移".repeat(90);
    for (const content of [summary, "字".repeat(300), "### 总结\n" + summary + "\n~~~\n### 示例\n~~~\n### 空标题"]) {
      const rejected = await client.callTool({ name: "dayline_journal", arguments: { content, source: "DSH" } });
      expect(rejected.isError).toBe(true);
      expect(JSON.stringify(rejected.content)).toContain("未写入");
    }
    const full = "### 校验\n" + "测试".repeat(160) + "\n\n### 迁移\n保留全部记录";
    for (const content of ["学习事务", "验证回滚", "短".repeat(299), full]) {
      const note = await client.callTool({ name: "dayline_journal", arguments: { content, source: "test" } });
      expect(note.isError).toBeFalsy();
    }
    const journal = readFileSync(join(cwd, dayKeyOf(now.getTime()) + ".md"), "utf8");
    expect(journal).toContain("学习事务");
    expect(journal).toContain("验证回滚");
    expect(journal).toContain(full);
    expect(journal).not.toContain("## DSH");
    expect(journal).not.toContain(summary);
    const week = await client.callTool({ name: "dayline_week", arguments: { week: "next" } });
    expect(JSON.stringify(week.content)).toContain("周日考试");
    expect(JSON.stringify(week.content)).toContain("共 1 件事");
    for (const markdown of ["## 上午\n阅读", "## 下午\n练习"]) {
      const plan = await client.callTool({ name: "dayline_study_plan", arguments: { date, markdown } });
      expect(plan.isError).toBeFalsy();
    }
    const second = await client.callTool({
      name: "dayline_add_event", arguments: { date: "下周五", title: "校庆", all_day: true, notes: "通信学院" },
    });
    expect(second.isError).toBeFalsy();
    const db = new DatabaseSync(join(cwd, "test.db"), { readOnly: true });
    try {
      const plans = db.prepare("SELECT day_key, note_path FROM events WHERE source='study-plan'").all();
      expect(plans).toMatchObject([{ day_key: date }]);
      expect(readFileSync(join(cwd, String(plans[0].note_path)), "utf8")).toContain("## 上午\n阅读\n\n## 下午\n练习");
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
