import { addDays, startOfDayMs } from "../shared/datetime.ts";
import { getDb } from "./db.ts";
import * as service from "./service.ts";

const force = process.argv.includes("--force");

const DEMO = [
  { offset: 0, hour: 15, minute: 0, title: "投递字节跳动 · 后端实习", notes: "官网投递，简历 v3，附项目链接", tag: "求职" },
  { offset: 1, hour: 10, minute: 0, title: "复习《操作系统》第三章", notes: "进程调度 + 死锁", tag: "学习" },
  { offset: 2, allDay: true, title: "整理本周投递记录", tag: "求职" },
  { offset: 3, hour: 14, minute: 0, title: "面试：美团基础架构（线上）", notes: "腾讯会议，提前 10 分钟进", tag: "求职" },
  { offset: 4, hour: 20, minute: 0, title: "刷 LeetCode 每日一题", tag: "学习" },
  { offset: 5, allDay: true, title: "复盘：本周学习记录", notes: "把对话里没落地的待办补进日历", tag: "学习" },
];

function countEvents(): number {
  const row = getDb().prepare("SELECT COUNT(*) AS n FROM events").get() as unknown as { n: number };
  return Number(row.n);
}

const existing = countEvents();
if (existing > 0 && !force) {
  console.log(`数据库里已经有 ${existing} 条事件了，跳过。要重置就加 --force。`);
  process.exit(0);
}

const startOfToday = startOfDayMs(Date.now());
let added = 0;

for (const item of DEMO) {
  const day = addDays(startOfToday, item.offset);
  const startMs = item.allDay
    ? day
    : new Date(new Date(day).setHours(item.hour ?? 10, item.minute ?? 0, 0, 0)).getTime();
  const outcome = service.addEvent(
    {
      title: item.title,
      startMs,
      allDay: Boolean(item.allDay),
      endMs: item.allDay ? null : startMs + 3_600_000,
      notes: item.notes ?? "",
      source: "seed",
      tags: [item.tag],
    },
    { batchLabel: "示例数据" },
  );
  if (outcome.event) added += 1;
}

console.log(`已写入 ${added} 条示例事件。运行 npm run dev 打开日历。`);
