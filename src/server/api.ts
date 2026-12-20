import { Hono } from "hono";
import path from "node:path";
import { DAY_MS, addDays, dayKeyOf, fmtTime, startOfDayMs } from "../shared/datetime.ts";
import { kindLabel } from "../shared/conflict.ts";
import type { Candidate, ConflictChoice, DaylineEvent, EventDraft, EventStatus } from "../shared/types.ts";
import { extractCandidates } from "./extract.ts";
import * as journal from "./journal.ts";
import { listModelOptions, llmConfig, llmReady, resolveModel, testLlm } from "./llm.ts";
import { lanAddress, lanEnabled } from "./net.ts";
import * as notes from "./notes.ts";
import { detectKind, normalizePushUrl, sendPush } from "./push.ts";
import { pushQuota, recentReminders } from "./reminders.ts";
import { runDigest } from "./scheduler.ts";
import * as service from "./service.ts";
import { getSettings, saveSettings, type Settings } from "./settings.ts";
import * as store from "./store.ts";
import { isRepeatRule } from "../shared/recurrence.ts";

export function toMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const trimmed = value.trim();
    // 纯数字按 epoch 毫秒理解，避免 from=0 这类调用被 Date.parse 拒掉
    if (/^\d{10,}$/.test(trimmed)) return Number(trimmed);
    const t = Date.parse(trimmed);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

// 纯日期按本地自然日查询，精确时间仍使用半开区间。
function rangeBoundary(value: string, end = false): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return toMs(value);
  const midnight = Date.parse(value + "T00:00:00");
  if (!Number.isFinite(midnight) || dayKeyOf(midnight) !== value) return null;
  return end ? addDays(midnight, 1) : midnight;
}

function badRequest(message: string) {
  return { ok: false as const, error: message };
}

const STATUSES: EventStatus[] = ["planned", "done", "skipped"];
const CHOICES: ConflictChoice[] = ["keep_both", "replace", "discard"];

/** 把一天的安排渲染成一段话，让别的项目的 Agent 拿到就能直接念 */
function renderAgenda(snapshot: { dayKey: string; events: DaylineEvent[] }): string {
  if (snapshot.events.length === 0) return `${snapshot.dayKey} 没有安排。`;
  const lines = [`${snapshot.dayKey}，共 ${snapshot.events.length} 件事：`];
  for (const event of snapshot.events) {
    const when = event.allDay ? "全天" : `${fmtTime(event.startMs)}–${fmtTime(event.endMs)}`;
    const mark = event.status === "done" ? "（已完成）" : "";
    lines.push(`· ${when}「${event.title}」${mark} id=${event.id.slice(0, 8)}`);
  }
  return lines.join("\n");
}

export function createApi() {
  const app = new Hono();

  app.get("/api/health", (c) =>
    c.json({
      ok: true,
      name: "dayline",
      today: dayKeyOf(Date.now()),
      llm: llmReady(),
    }),
  );

  app.get("/api/events", (c) => {
    const fromParam = c.req.query("from");
    const toParam = c.req.query("to");
    const from = fromParam ? rangeBoundary(fromParam) : startOfDayMs(Date.now()) - 7 * DAY_MS;
    const to = toParam ? rangeBoundary(toParam, true) : addDays(startOfDayMs(Date.now()), 30);
    if (from === null || to === null) return c.json(badRequest("from/to 不是合法时间"), 400);
    return c.json({ ok: true, events: service.rangeEvents(from, to) });
  });

  // ------------------------------------------------------------ 给别的项目的 Agent 用
  //
  // 别的项目（比如 dp）想让自己的 AI 读写这个日历，如果直接跑 CLI，就得访问
  // 工作区外的脚本和 sqlite 文件，每一条命令都会触发沙箱审批。
  // 走 HTTP 就没有这个问题——它只是网络请求。
  //
  // 这三个接口刻意做成"一段话进、一段话出"，Agent 拿到就能直接念给用户，
  // 不需要再自己拼格式。

  /** 今天的日期 + 安排，一段话 */
  app.get("/api/today", (c) => {
    const snapshot = service.todaySnapshot();
    return c.json({ ok: true, ...snapshot, text: renderAgenda(snapshot) });
  });

  /** 某段时间的安排，一段话 */
  app.get("/api/range", (c) => {
    const fromParam = c.req.query("from");
    const toParam = c.req.query("to");
    const from = fromParam ? rangeBoundary(fromParam) : startOfDayMs(Date.now());
    const to = toParam ? rangeBoundary(toParam, true) : addDays(startOfDayMs(Date.now()), 7);
    if (from === null || to === null) return c.json(badRequest("from/to 要写成 YYYY-MM-DD"), 400);
    if (to <= from) return c.json(badRequest("时间范围无效"), 400);
    const lastDay = dayKeyOf(to - 1);

    const events = service.rangeEvents(from, to);
    const byDay = new Map<string, typeof events>();
    for (const event of events) {
      const key = dayKeyOf(event.startMs);
      byDay.set(key, [...(byDay.get(key) ?? []), event]);
    }
    const lines = [`${dayKeyOf(from)} 到 ${lastDay}，共 ${events.length} 件事：`];
    for (const [key, list] of [...byDay.entries()].sort()) {
      lines.push(`${key}`);
      for (const event of list) {
        lines.push(`  ${event.allDay ? "全天" : new Date(event.startMs).toTimeString().slice(0, 5)} ${event.title}`);
      }
    }
    return c.json({ ok: true, from: dayKeyOf(from), to: lastDay, events, text: lines.join("\n") });
  });

  /** 一句话写日程：和网页上的「说一句」完全一样，冲突照样进待定 */
  app.post("/api/quick", async (c) => {
    const body = await c.req.json().catch(() => null);
    const input = typeof body?.text === "string" ? body.text.trim() : "";
    if (!input) return c.json(badRequest("请输入日程"), 400);
    const now = Date.now();
    const timer = input.match(/^(\d{1,5})\s*(秒|分钟|小时)\s*之?后[，,\s]*提醒我\s*([^；;\n]+)$/);
    if (timer && Number(timer[1]) > 0 && timer[3].trim()) {
      const unitMs = timer[2] === "小时" ? 3600000 : timer[2] === "分钟" ? 60000 : 1000;
      const startMs = now + Number(timer[1]) * unitMs;
      const outcome = service.addEvent({
        title: timer[3].trim(), startMs, allDay: false, remindBeforeMin: 0, notes: input, source: "quick",
      });
      return c.json({ ok: true, kinds: [outcome.kind], reminder: fmtTime(startMs) });
    }
    const parsed = await extractCandidates(input, now, undefined, { ruleFirst: true });
    if (!parsed.candidates.length) return c.json(badRequest("没听出时间，请补充日期或时间"), 422);
    const kinds = parsed.candidates.map(item => service.addEvent({
      ...item, notes: item.evidence ?? "", source: "quick",
    }).kind);
    return c.json({ ok: true, kinds });
  });

  app.post("/api/say", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { text?: string } | null;
    if (!body?.text?.trim()) return c.json(badRequest("缺 text"), 400);

    const parsed = await extractCandidates(body.text, Date.now());
    if (parsed.candidates.length === 0) {
      return c.json(
        { ok: false, wrote: 0, text: "没听出时间。换个说法试试，比如「明天下午三点投字节」" },
        422,
      );
    }

    const outcomes = service.importCandidates(parsed.candidates, { label: `接口 ${body.text.slice(0, 20)}` });
    const lines = outcomes.map((item) => `· ${item.candidate.title} — ${kindLabel(item.kind)}`);
    return c.json({
      ok: true,
      wrote: outcomes.filter((item) => item.kind === "created" || item.kind === "merged").length,
      outcomes,
      text: lines.join("\n"),
    });
  });

  app.post("/api/events", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json(badRequest("请求体不是合法 JSON"), 400);

    const startMs = toMs(body.startMs ?? body.start);
    if (startMs === null) return c.json(badRequest("缺少 startMs"), 400);
    const title = typeof body.title === "string" ? body.title : "";

    const draft: EventDraft = {
      title,
      startMs,
      endMs: toMs(body.endMs ?? body.end),
      allDay: Boolean(body.allDay),
      notes: typeof body.notes === "string" ? body.notes : "",
      tags: Array.isArray(body.tags) ? (body.tags as string[]) : [],
      source: typeof body.source === "string" ? body.source : "manual",
      sourceRef: typeof body.sourceRef === "string" ? body.sourceRef : null,
      remindBeforeMin: typeof body.remindBeforeMin === "number" ? body.remindBeforeMin : null,
    };

    try {
      if (isRepeatRule(body.repeat)) {
        const result = service.createSeries(draft, body.repeat);
        if (!result.ok) {
          return c.json({
            ok: true,
            kind: "conflict",
            event: null,
            conflicts: result.conflicts.flatMap((item) => item.events),
            pendingId: null,
            batchId: "",
            seriesId: null,
            conflictStarts: result.conflicts.map((item) => item.startMs),
          });
        }
        return c.json({
          ok: true,
          kind: "created",
          event: null,
          conflicts: [],
          pendingId: null,
          batchId: "",
          seriesId: result.seriesId,
          seriesCreated: result.created,
        });
      }

      const outcome = service.addEvent(draft, { batchLabel: "手动新增" });
      return c.json({ ok: true, ...outcome });
    } catch (error) {
      return c.json(badRequest((error as Error).message), 400);
    }
  });

  app.patch("/api/events/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json(badRequest("请求体不是合法 JSON"), 400);

    const patch: store.EventPatch = {};
    if (typeof body.title === "string") patch.title = body.title;
    if (body.startMs !== undefined || body.start !== undefined) {
      const ms = toMs(body.startMs ?? body.start);
      if (ms === null) return c.json(badRequest("startMs 不合法"), 400);
      patch.startMs = ms;
    }
    if (body.endMs !== undefined || body.end !== undefined) {
      const ms = toMs(body.endMs ?? body.end);
      if (ms !== null) patch.endMs = ms;
    }
    if (body.allDay !== undefined) patch.allDay = Boolean(body.allDay);
    if (typeof body.notes === "string") patch.notes = body.notes;
    if (Array.isArray(body.tags)) patch.tags = body.tags as string[];
    if (typeof body.status === "string" && STATUSES.includes(body.status as EventStatus)) {
      patch.status = body.status as EventStatus;
    }
    if (body.remindBeforeMin === null) {
      patch.remindBeforeMin = null;
    } else if (typeof body.remindBeforeMin === "number") {
      patch.remindBeforeMin = body.remindBeforeMin;
    }

    const updated = store.updateEvent(id, patch);
    if (!updated) return c.json(badRequest("事件不存在"), 404);
    return c.json({ ok: true, event: updated });
  });

  app.delete("/api/events/:id", (c) => {
    const ok = service.deleteEventCascade(c.req.param("id"));
    return c.json(ok ? { ok: true } : badRequest("事件不存在"), ok ? 200 : 404);
  });

  app.delete("/api/series/:id", (c) => {
    const result = service.stopSeries(c.req.param("id"));
    return c.json(result, result.ok ? 200 : 404);
  });

  app.get("/api/pending", (c) => {
    return c.json({ ok: true, pending: store.listPending("open") });
  });

  app.post("/api/pending/:id/resolve", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { choice?: string } | null;
    const choice = body?.choice as ConflictChoice | undefined;
    if (!choice || !CHOICES.includes(choice)) {
      return c.json(badRequest("choice 必须是 keep_both / replace / discard"), 400);
    }
    const outcome = service.resolvePending(c.req.param("id"), choice);
    if (!outcome.ok) return c.json(badRequest("这条待定项已经处理过了"), 409);
    return c.json({ ...outcome, ok: true });
  });

  app.get("/api/stats", (c) => {
    const from = toMs(c.req.query("from"));
    const to = toMs(c.req.query("to"));
    if (from === null || to === null) return c.json(badRequest("from/to 不是合法时间"), 400);
    if (to <= from) return c.json(badRequest("to 必须晚于 from"), 400);
    return c.json({ ok: true, ...service.computeStats(from, to) });
  });

  app.get("/api/models", async (c) => {
    return c.json({ ok: true, options: await listModelOptions() });
  });

  app.post("/api/import/parse", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      text?: string;
      fileName?: string;
      modelId?: string;
      ruleFirst?: boolean;
    } | null;
    if (!body || typeof body.text !== "string") return c.json(badRequest("缺少 text"), 400);
    const forced = body.modelId === undefined ? undefined : await resolveModel(body.modelId);
    // 只有「说一句」会带 ruleFirst：一句话输入先走规则，毫秒出结果
    const result = await extractCandidates(body.text, Date.now(), forced, {
      ruleFirst: body.ruleFirst === true,
    });
    return c.json({ ok: true, ...result, modelId: body.modelId ?? "auto" });
  });

  app.post("/api/import/commit", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      candidates?: Candidate[];
      sourceRef?: string;
    } | null;
    if (!body || !Array.isArray(body.candidates) || body.candidates.length === 0) {
      return c.json(badRequest("没有要写入的候选事件"), 400);
    }
    const outcomes = service.importCandidates(body.candidates, {
      label: body.sourceRef ? `导入 ${body.sourceRef}` : "导入对话",
      source: body.sourceRef ? `import:${body.sourceRef}` : "import",
      sourceRef: body.sourceRef ?? null,
    });
    return c.json({
      ok: true,
      batchId: outcomes[0]?.batchId ?? null,
      outcomes,
    });
  });

  app.get("/api/batches", (c) => c.json({ ok: true, batches: store.listRecentBatches(20) }));

  app.post("/api/batches/:id/undo", (c) => {
    const outcome = service.undoBatch(c.req.param("id"));
    return c.json(outcome, outcome.ok ? 200 : 409);
  });

  app.get("/api/summary", (c) => {    const snapshot = service.todaySnapshot();
    return c.json({
      ok: true,
      ...snapshot,
      overdue: service.overdueEvents().slice(0, 20),
      pendingCount: store.listPending("open").length,
    });
  });

  app.get("/api/mcp-config", (c) => {
    // Dayline 跑在项目根目录，MCP 入口就在 src/mcp/stdio.ts；Node 24 能直接跑 .ts，
    // 不需要 tsx 之类的转译器，所以 command 就是 node。
    const entry = process.cwd();
    const entryScript = path.join(entry, "src", "mcp", "stdio.ts");
    return c.json({
      ok: true,
      stdioCommand: `node "${entryScript}"`,
      json: {
        mcpServers: {
          dayline: {
            // 标准 MCP 里 name 从键名推、不必写；Cherry Studio 的校验把它标成必填，
            // 加上这一行两边都能用（其他客户端会忽略它）
            name: "dayline",
            command: "node",
            args: [entryScript],
          },
        },
      },
    });
  });

  // ---------------------------------------------------------------- notes

  app.get("/api/events/:id/note", (c) => {
    try {
      const note = notes.readNote(c.req.param("id"));
      return c.json(
        note
          ? { ok: true, exists: true, content: note.content, fileName: note.fileName }
          : { ok: true, exists: false, content: "", fileName: null },
      );
    } catch (error) {
      return c.json(badRequest((error as Error).message), 400);
    }
  });

  app.put("/api/events/:id/note", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { content?: unknown } | null;
    if (typeof body?.content !== "string") return c.json(badRequest("缺少 content"), 400);
    try {
      const note = notes.saveNote(c.req.param("id"), body.content);
      return c.json({ ok: true, exists: true, ...note });
    } catch (error) {
      return c.json(badRequest((error as Error).message), 400);
    }
  });

  app.delete("/api/events/:id/note", (c) => {
    try {
      const removed = notes.removeNote(c.req.param("id"));
      return c.json({ ok: true, removed });
    } catch (error) {
      return c.json(badRequest((error as Error).message), 400);
    }
  });

  app.post("/api/events/:id/note/generate", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { source?: string } | null;
    try {
      const result = await notes.generateNote(
        c.req.param("id"),
        typeof body?.source === "string" ? body.source : "",
      );
      return c.json({ ok: true, ...result });
    } catch (error) {
      return c.json(badRequest((error as Error).message), 400);
    }
  });

  app.get("/api/journal", (c) => {
    const dayKey = c.req.query("day") ?? dayKeyOf(Date.now());
    return c.json({ ok: true, dayKey, content: journal.readJournal(dayKey) });
  });

  app.post("/api/journal", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      content?: string;
      source?: string;
      day?: string;
    } | null;
    if (!body?.content?.trim()) return c.json(badRequest("content 不能为空"), 400);
    if (body.day !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(body.day)) {
      return c.json(badRequest("day 要写成 YYYY-MM-DD"), 400);
    }
    try {
      const result = journal.appendJournal({
        content: body.content,
        source: body.source ?? "网页",
        ...(body.day ? { dayKey: body.day } : {}),
      });
      return c.json({ ok: true, ...result });
    } catch (error) {
      return c.json(badRequest((error as Error).message), 400);
    }
  });

  app.get("/api/search", (c) => {
    const query = (c.req.query("q") ?? "").trim();
    if (query.length === 0) return c.json({ ok: true, events: [] });
    return c.json({ ok: true, events: store.searchEvents(query.slice(0, 60)) });
  });

  /** 弹一个 Windows 原生「选择文件夹」对话框，把绝对路径带回来 */
  app.post("/api/pick-folder", async (c) => {
    if (process.platform !== "win32") {
      return c.json(badRequest("这个功能只支持 Windows，Mac 上请手填路径"), 400);
    }
    const { execFile } = await import("node:child_process");
    const script = [
      "Add-Type -AssemblyName System.Windows.Forms",
      "$d = New-Object System.Windows.Forms.FolderBrowserDialog",
      "$d.Description = '选择 Dayline 的学习日记目录'",
      "$d.ShowNewFolderButton = $true",
      "if ($d.ShowDialog() -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }",
    ].join("; ");

    const picked = await new Promise<string>((resolve) => {
      execFile(
        "powershell.exe",
        ["-STA", "-NoProfile", "-NonInteractive", "-Command", script],
        { timeout: 180_000, windowsHide: true },
        (error, stdout) => resolve(error ? "" : stdout.trim()),
      );
    });

    if (!picked) return c.json({ ok: true, path: null, cancelled: true });
    return c.json({ ok: true, path: picked });
  });

  // ---------------------------------------------------------------- backup

  app.get("/api/export", (c) => {
    const bundle = service.exportBundle();
    c.header("content-disposition", `attachment; filename="dayline-backup-${dayKeyOf(Date.now())}.json"`);
    return c.json(bundle);
  });

  app.post("/api/import/backup", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { bundle?: unknown } | null;
    if (!body?.bundle) return c.json(badRequest("缺少 bundle"), 400);
    try {
      const result = service.restoreBundle(body.bundle as Parameters<typeof service.restoreBundle>[0]);
      return c.json({ ok: true, ...result });
    } catch (error) {
      return c.json(badRequest((error as Error).message), 400);
    }
  });

  // ---------------------------------------------------------------- settings

  /** 密钥只进不出：回给前端的是「有没有配」，不是密钥本身 */
  const publicSettings = (settings: Settings) => {
    const { llmApiKey, lanPin, ...rest } = settings;
    return { ...rest, llmApiKeySet: Boolean(llmApiKey) };
  };

  app.get("/api/lan", (c) => {
    const enabled = lanEnabled();
    return c.json({
      ok: true,
      enabled,
      address: enabled ? lanAddress() : null,
      port: Number(process.env.PORT ?? 5178),
      pin: enabled ? getSettings().lanPin : "",
    });
  });

  app.get("/api/settings", (c) => {
    const settings = getSettings();
    return c.json({
      ok: true,
      settings: publicSettings(settings),
      kind: settings.pushUrl ? detectKind(settings.pushUrl) : null,
      llmReady: llmReady(),
    });
  });

  app.put("/api/settings", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json(badRequest("请求体不是合法 JSON"), 400);

    const patch: Partial<Settings> = {};
    if (typeof body.pushEnabled === "boolean") patch.pushEnabled = body.pushEnabled;
    // 允许直接粘 Server酱 的 SendKey，存之前统一补成完整地址
    if (typeof body.pushUrl === "string") patch.pushUrl = normalizePushUrl(body.pushUrl);
    if (typeof body.pushTime === "string") {
      const match = body.pushTime.trim().match(/^(\d{1,2}):(\d{2})$/);
      if (!match) return c.json(badRequest("pushTime 要写成 08:00 这种格式"), 400);
      const hour = Number(match[1]);
      const minute = Number(match[2]);
      if (hour > 23 || minute > 59) return c.json(badRequest("pushTime 不是合法时间"), 400);
      patch.pushTime = `${String(hour).padStart(2, "0")}:${match[2]}`;
    }

    // 模型：密钥留空表示「不修改」，显式清除要用 clearLlmKey
    if (typeof body.llmBaseUrl === "string") patch.llmBaseUrl = body.llmBaseUrl.trim();
    if (typeof body.llmModel === "string") patch.llmModel = body.llmModel.trim();
    if (typeof body.llmApiKey === "string" && body.llmApiKey.trim()) {
      patch.llmApiKey = body.llmApiKey.trim();
    }
    if (body.clearLlmKey === true) patch.llmApiKey = "";

    // 学习日记目录：空字符串表示放回默认的 journal/
    if (typeof body.journalDir === "string") patch.journalDir = body.journalDir.trim();

    // 提醒发到哪：desktop = 只弹电脑（不占额度），push = 只发微信，both = 两边
    if (body.reminderChannel === "desktop" || body.reminderChannel === "push" || body.reminderChannel === "both") {
      patch.reminderChannel = body.reminderChannel;
    }

    const settings = saveSettings(patch);
    return c.json({
      ok: true,
      settings: publicSettings(settings),
      kind: settings.pushUrl ? detectKind(settings.pushUrl) : null,
      llmReady: llmReady(),
    });
  });

  app.post("/api/push/test", async (c) => {
    const result = await runDigest({ force: true, markSent: false });
    return c.json({ ok: result.sent, ...result }, result.sent ? 200 : 502);
  });

  /** 按当前渠道真发一条提醒（微信那条走真实通道，页面黑卡片由前端自己弹） */
  app.post("/api/push/test-reminder", async (c) => {
    const settings = getSettings();
    const channel = settings.reminderChannel ?? "desktop";
    if (channel === "desktop") return c.json({ ok: true, sent: false, reason: "当前渠道是「只弹电脑」" });
    if (!settings.pushUrl) return c.json({ ok: true, sent: false, reason: "还没有填推送地址" });
    const result = await sendPush(settings.pushUrl, "5 分钟后：测试提醒", "这是一条来自 Dayline 的测试提醒");
    return c.json({ ok: true, sent: result.ok, reason: result.ok ? "已发到微信" : (result.error ?? `HTTP ${result.status ?? 0}`) });
  });

  app.get("/api/push/quota", (c) => c.json({ ok: true, ...pushQuota() }));

  /** 网页轮询这个，弹系统通知（不占 Server酱 额度） */
  app.get("/api/notify/pending", (c) => c.json({ ok: true, items: recentReminders() }));

  app.post("/api/llm/test", async (c) => {
    const config = llmConfig();
    if (!config) return c.json({ ok: false, error: "还没填接口地址和密钥" }, 400);
    const result = await testLlm(config);
    return c.json(result, result.ok ? 200 : 502);
  });

  return app;
}
