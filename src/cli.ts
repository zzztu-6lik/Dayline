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
import { runTool } from "./server/mcp.ts";

const HELP = `Dayline CLI

  today                              今天几号 + 今天的安排
  list  --from YYYY-MM-DD [--to ...] 查某个区间的安排
  add   --title 标题 [--date] [--start] [--end] [--all-day] [--notes]
                                     写一条日程；时间冲突时不会写入，会给待定 id
  pending                            还没处理的冲突
  resolve --id <待定id> --choice keep_both|replace|discard
                                     处理一条冲突
  note  --event <短id> (--markdown 文本 | --file 路径)
                                     给某条日程写学习笔记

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

    default:
      console.log(HELP);
      process.exit(command ? 1 : 0);
  }

  console.log(result.content[0]?.text ?? "");
  process.exit(result.isError ? 1 : 0);
}

void main();
