#!/usr/bin/env node
/**
 * Dayline CLI —— 给 agent 用的命令行入口。
 *
 * 每个子命令都直接调用 MCP 那一套工具实现，所以命令行、MCP、网页
 * 三方行为完全一致：冲突一样会拦下来、一样会让你选。
 *
 * 用法：
 *   node src/cli.ts today
 *   node src/cli.ts list --from 2026-12-01 --to 2026-12-08
 *   node src/cli.ts add --title "投递字节跳动" --date 2026-12-09 --start 15:00
 *   node src/cli.ts add --title "整理投递记录" --date 2026-12-12 --all-day
 *   node src/cli.ts pending
 *   node src/cli.ts resolve --id 9957f463 --choice keep_both
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dayKeyOf, fmtTime } from "./shared/datetime.ts";
import { extractCandidates } from "./server/extract.ts";
import { runTool } from "./server/mcp.ts";
import * as service from "./server/service.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const BEGIN = "<!-- dayline:begin -->";
const END = "<!-- dayline:end -->";

/** 给别的项目用的一小段说明——不是把 Dayline 复制过去，只是告诉 agent 门在哪 */
function projectSnippet(): string {
  const cliPath = path.join(REPO_ROOT, "src", "cli.ts").replace(/\\/g, "/");
  return `${BEGIN}
## 日程 / Dayline

用户说到「要做什么、哪天做」时，别只回答——真的写进他的日历。

### 首选：MCP 工具（最快，不联网、不碰文件）

如果你能直接看到 \`mcp__dayline__dayline_today\`、\`mcp__dayline__dayline_add_event\` 这类工具，
**就用它们**——那是进程内调用，几毫秒出结果，也不需要 Dayline 服务开着。

常用三个：\`dayline_today\`（今天几号+安排）、\`dayline_add_event\`（写一条）、\`dayline_list_events\`（查区间）。

### 次选：走 HTTP（没有 MCP 工具时）

Dayline 的本机服务默认在 \`http://127.0.0.1:5178\`（没起服务就用下面的命令）。

- 今天几号 + 今天的安排：\`curl -s http://127.0.0.1:5178/api/today\`
  （返回里的 \`text\` 字段是一段话，直接念给用户）
- 查一段时间：\`curl -s "http://127.0.0.1:5178/api/range?from=2026-12-08&to=2026-12-14"\`
- 一句话写日程：\`curl -s -X POST http://127.0.0.1:5178/api/say -H "content-type: application/json" -d "{\\"text\\":\\"周三下午三点投字节\\"}"\`
- 还没处理的冲突：\`curl -s http://127.0.0.1:5178/api/pending\`

### 兜底：命令行（MCP 和 HTTP 都用不了时）

- 命令：\`dayline\`（找不到时用 \`node "${cliPath}"\`）
- **先跑 \`dayline today\` 拿今天的日期**，不要自己推算
- 写一条：\`dayline add --title "投递字节跳动" --date 2026-12-09 --start 15:00\`
  （没给时间就加 \`--all-day\`）
- 返回里出现「时间冲突」或「很像」时**必须停下来问用户**，再执行
  \`dayline resolve --id <短id> --choice keep_both|replace|discard\`

### 两种方式共通的规矩

- 一次只写一条，别一口气批量写完就说"都记好了"
- 冲突永远先问，不要自己选 keep_both 或 replace
- **问「明天 / 后天 / 这周」必须真的去查那几天**：\`dayline_today\` 只返回今天，
  拿它的结果推断明天是空的，就是编造。用 \`dayline_list_events\` 查区间，查到什么说什么

完整规则见 Dayline 仓库根目录的 AGENTS.md。
${END}`;
}

function writeProjectInstruction(targetDir: string): { file: string; action: string } {
  const file = path.join(targetDir, "AGENTS.md");
  const snippet = projectSnippet();
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";

  const pattern = new RegExp(`${BEGIN}[\\s\\S]*?${END}`);
  let next: string;
  let action: string;

  if (pattern.test(existing)) {
    next = existing.replace(pattern, snippet);
    action = "更新了已有的 Dayline 段落";
  } else {
    next = `${existing.trim() ? `${existing.trimEnd()}\n\n` : ""}${snippet}\n`;
    action = existing.trim() ? "追加了一段说明" : "新建了 AGENTS.md";
  }

  fs.writeFileSync(file, next, "utf8");
  return { file, action };
}

const HELP = `Dayline CLI

  today                              今天几号 + 今天的安排
  week  --week this|next             本周或下周（周一至周日）
  list  --from YYYY-MM-DD [--to ...] 查某个区间的安排（含结束当天）
  add   --title 标题 [--date] [--start] [--end] [--all-day] [--notes]
       [--repeat daily|weekly|weekdays|monthly] [--remind 15]
                                     写一条日程；--remind 表示提前 N 分钟推微信
  pending                            还没处理的冲突
  resolve --id <待定id> --choice keep_both|replace|discard
                                     处理一条冲突
  stop  --event <短id>               停掉一条重复日程（未来的删掉，过去的留着）
  note  --event <短id> (--markdown 文本 | --file 路径)
                                     给某条日程写学习笔记
  journal --content 文本 | --file 笔记.md [--day 2026-12-08] [--source 谁]
                                     追加进学习日记（一天一个 .md，整篇也行）
  import --file 对话.md [--dry]      把一份对话记录抽成日程（--dry 只看不写）
  export --out backup.json           整库备份（不含密钥）
  restore --file backup.json --yes   从备份恢复（会清空当前数据）
  init  [--path 目录]                给另一个项目写 Dayline 说明（默认当前目录）

提示：--date 不填就是今天；--start 不填就是全天事件。
`;

type Flags = Record<string, string | true>;

function parseFlags(args: string[]): Flags {
  const out: Flags = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = args[i + 1];
    if (!next || next.startsWith("--")) {
      out[key] = true;
    } else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

function text(value: string | true | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);

  let result;
  switch (command) {
    case "today":
      result = await runTool("dayline_today", {});
      break;

    case "week":
      result = await runTool("dayline_week", { week: text(flags.week) });
      break;
    case "list":
      result = await runTool("dayline_list_events", {
        from: text(flags.from),
        to: text(flags.to),
      });
      break;

    case "add":
      result = await runTool("dayline_add_event", {
        title: text(flags.title),
        date: text(flags.date),
        start: text(flags.start),
        end: text(flags.end),
        all_day: flags["all-day"] === true || flags.allDay === true,
        notes: text(flags.notes),
        repeat: text(flags.repeat),
        remind_before: flags.remind ? Number(flags.remind) : undefined,
      });
      break;

    case "pending":
      result = await runTool("dayline_pending_conflicts", {});
      break;

    case "resolve":
      result = await runTool("dayline_resolve_conflict", {
        pending_id: text(flags.id),
        choice: text(flags.choice),
      });
      break;

    case "stop":
      result = await runTool("dayline_stop_series", { event_id: text(flags.event) });
      break;

    case "note": {
      const file = text(flags.file);
      let markdown = text(flags.markdown);
      if (file) {
        try {
          markdown = fs.readFileSync(file, "utf8");
        } catch (error) {
          console.error(`读不到 ${file}：${(error as Error).message}`);
          process.exit(1);
        }
      }
      result = await runTool("dayline_write_note", {
        event_id: text(flags.event),
        markdown,
      });
      break;
    }

    case "export": {
      const out = text(flags.out);
      if (!out) {
        console.error("要指定输出文件：dayline export --out backup.json");
        process.exit(1);
      }
      const bundle = service.exportBundle();
      fs.writeFileSync(path.resolve(out), JSON.stringify(bundle, null, 2), "utf8");
      console.log(
        `✅ 已导出到 ${path.resolve(out)}\n   事件 ${bundle.events.length} 条 · 重复系列 ${bundle.series.length} 个 · 笔记 ${bundle.notes.length} 篇 · 待定 ${bundle.pending.length} 条`,
      );
      console.log("   注意：推送地址和模型密钥不写进备份，恢复后要重新填。");
      process.exit(0);
      break;
    }

    case "restore": {
      const file = text(flags.file);
      if (!file) {
        console.error("要指定备份文件：dayline restore --file backup.json --yes");
        process.exit(1);
      }
      if (flags.yes !== true) {
        console.error("恢复会清空当前所有事件和笔记。确认无误再加 --yes。");
        process.exit(1);
      }
      const raw = JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
      const result = service.restoreBundle(raw);
      console.log(
        `✅ 已恢复：事件 ${result.events} 条 · 系列 ${result.series} 个 · 笔记 ${result.notes} 篇 · 待定 ${result.pending} 条`,
      );
      process.exit(0);
      break;
    }

    case "import": {
      const fileArg = text(flags.file);
      if (!fileArg) {
        console.error("要指定对话文件：dayline import --file 对话.md");
        process.exit(1);
      }
      const fullPath = path.resolve(fileArg);
      if (!fs.existsSync(fullPath)) {
        console.error(`文件不存在：${fullPath}`);
        process.exit(1);
      }
      const content = fs.readFileSync(fullPath, "utf8");
      const parsed = await extractCandidates(content);
      if (parsed.candidates.length === 0) {
        console.log("没抽到带日期的事件。试试把「周三下午三点」这类时间写清楚一点。");
        process.exit(0);
      }

      if (flags.dry === true) {
        console.log(`（预览模式，没有写入）${parsed.engine === "llm" ? "模型抽取" : "规则解析"}抽到 ${parsed.candidates.length} 条：`);
        for (const candidate of parsed.candidates) {
          const day = dayKeyOf(candidate.startMs);
          const when = candidate.allDay ? `${day} 全天` : `${day} ${fmtTime(candidate.startMs)}`;
          console.log(`  - ${when}  ${candidate.title}`);
        }
        process.exit(0);
      }

      const sourceRef = path.basename(fullPath);
      const outcomes = service.importCandidates(parsed.candidates, {
        label: `导入 ${sourceRef}`,
        source: `import:${sourceRef}`,
        sourceRef,
      });
      const tally = { created: 0, merged: 0, duplicate: 0, similar: 0, conflict: 0 };
      for (const outcome of outcomes) tally[outcome.kind] += 1;
      console.log(
        `✅ 导入 ${sourceRef}：新建 ${tally.created} · 并入 ${tally.merged} · 重复跳过 ${tally.duplicate} · 很像待定 ${tally.similar} · 撞时间待定 ${tally.conflict}`,
      );
      if (tally.similar + tally.conflict > 0) {
        console.log("   进待定的用 dayline pending 看，处理完再 resolve。");
      }
      process.exit(0);
      break;
    }

    case "journal": {
      const file = text(flags.file);
      const content = file ? fs.readFileSync(path.resolve(file), "utf8") : text(flags.content);
      if (!content?.trim()) {
        console.error('要写点什么：dayline journal --content "今天学了 X"');
        process.exit(1);
      }
      result = await runTool("dayline_journal", {
        content,
        source: text(flags.source) ?? "CLI",
        ...(text(flags.day) ? { day: text(flags.day) } : {}),
      });
      break;
    }

    case "init": {
      const targetDir = path.resolve(text(flags.path) ?? process.cwd());
      if (targetDir === REPO_ROOT) {
        console.log("这里就是 Dayline 自己，根目录已经有完整的 AGENTS.md，不用 init。");
        process.exit(0);
      }
      if (!fs.existsSync(targetDir)) {
        console.error(`目录不存在：${targetDir}`);
        process.exit(1);
      }
      const { file, action } = writeProjectInstruction(targetDir);
      console.log(`✅ ${action}：${file}`);
      console.log("");
      console.log("这个项目里的 AI 现在知道怎么调 Dayline 了（日历数据还是同一份，没有复制）。");
      console.log("如果还提示找不到 dayline 命令，先在 Dayline 目录跑一次 npm link。");
      process.exit(0);
    }

    default:
      console.log(HELP);
      process.exit(command ? 1 : 0);
  }

  console.log(result.content[0]?.text ?? "");
  process.exit(result.isError ? 1 : 0);
}

void main();
