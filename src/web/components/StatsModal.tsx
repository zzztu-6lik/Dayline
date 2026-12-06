import { useEffect, useMemo, useState } from "react";
import { DAY_MS, dayKeyOf, startOfDayMs } from "../../shared/datetime.ts";
import { api, type StatsResponse } from "../lib/api.ts";
import { Modal } from "./Modal.tsx";

type Range = "week" | "month";

const TAG_TONE: Record<string, string> = {
  求职: "bg-indigo-400",
  学习: "bg-amber-400",
  生活: "bg-stone-400",
};

function rangeOf(kind: Range): { from: number; to: number; label: string } {
  const today = startOfDayMs(Date.now());
  if (kind === "week") {
    const weekday = (new Date(today).getDay() + 6) % 7; // 周一 = 0
    const from = today - weekday * DAY_MS;
    return { from, to: from + 7 * DAY_MS, label: "本周" };
  }
  const d = new Date(today);
  const from = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const to = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  return { from, to, label: "本月" };
}

function fmtMinutes(minutes: number): string {
  if (minutes <= 0) return "0 分钟";
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`;
}

export function StatsModal({ onClose }: { onClose: () => void }) {
  const [range, setRange] = useState<Range>("week");
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const bounds = useMemo(() => rangeOf(range), [range]);

  useEffect(() => {
    setStats(null);
    setError(null);
    void api
      .stats(bounds.from, bounds.to)
      .then(setStats)
      .catch((err: Error) => setError(err.message));
  }, [bounds]);

  const days = useMemo(() => {
    const out: { dayKey: string; minutes: number; day: number; weekday: string }[] = [];
    const byKey = new Map((stats?.byDay ?? []).map((d) => [d.dayKey, d.minutes]));
    const total = Math.round((bounds.to - bounds.from) / DAY_MS);
    for (let i = 0; i < total; i += 1) {
      const ms = bounds.from + i * DAY_MS;
      const key = dayKeyOf(ms);
      const d = new Date(ms);
      out.push({
        dayKey: key,
        minutes: byKey.get(key) ?? 0,
        day: d.getDate(),
        weekday: ["日", "一", "二", "三", "四", "五", "六"][d.getDay()],
      });
    }
    return out;
  }, [bounds, stats]);

  // 两小时占满高度：只有一天有一小时的时候，也不至于看起来像柱状图塌了
  const maxMinutes = Math.max(120, ...days.map((d) => d.minutes));
  const maxCategory = Math.max(1, ...(stats?.byCategory ?? []).map((c) => c.minutes));

  return (
    <Modal
      title="时间都去哪了"
      subtitle="只统计有开始和结束的事件；全天事件不算时长"
      onClose={onClose}
      wide
      footer={
        <>
          <span className="text-[11px] text-stone-400">
            {stats ? `${stats.counts.timed} 件计时 · ${stats.counts.allDay} 件全天` : ""}
          </span>
          <div className="flex gap-1">
            {(["week", "month"] as Range[]).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setRange(item)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                  range === item ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                }`}
              >
                {item === "week" ? "本周" : "本月"}
              </button>
            ))}
          </div>
        </>
      }
    >
      {error ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">{error}</p>
      ) : !stats ? (
        <p className="py-10 text-center text-sm text-stone-400">统计中…</p>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-stone-50 px-3 py-2">
              <div className="text-[18px] font-semibold tabular-nums">{fmtMinutes(stats.minutesPlanned)}</div>
              <div className="text-[11px] text-stone-400">{bounds.label}计划</div>
            </div>
            <div className="rounded-xl bg-stone-50 px-3 py-2">
              <div className="text-[18px] font-semibold tabular-nums text-emerald-600">
                {fmtMinutes(stats.minutesDone)}
              </div>
              <div className="text-[11px] text-stone-400">已完成</div>
            </div>
            <div className="rounded-xl bg-stone-50 px-3 py-2">
              <div className="text-[18px] font-semibold tabular-nums">
                {stats.counts.done}/{stats.counts.total}
              </div>
              <div className="text-[11px] text-stone-400">事件完成</div>
            </div>
          </div>

          {stats.byCategory.length ? (
            <div>
              <p className="mb-2 text-[11px] font-medium text-stone-400">按分类</p>
              <div className="space-y-2">
                {stats.byCategory.map((cat) => (
                  <div key={cat.tag} className="flex items-center gap-2">
                    <span className="w-8 shrink-0 text-[12px] text-stone-600">{cat.tag}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-stone-100">
                      <div
                        className={`h-full rounded-full ${TAG_TONE[cat.tag] ?? "bg-stone-400"}`}
                        style={{ width: `${Math.max(3, (cat.minutes / maxCategory) * 100)}%` }}
                      />
                    </div>
                    <span className="w-20 shrink-0 text-right text-[11px] tabular-nums text-stone-500">
                      {fmtMinutes(cat.minutes)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div>
            <p className="mb-2 text-[11px] font-medium text-stone-400">每天</p>
            <div className="flex h-24 items-end gap-1">
              {days.map((day) => (
                <div key={day.dayKey} className="group flex flex-1 flex-col items-center justify-end">
                  {day.minutes > 0 ? (
                    <div
                      className="w-full rounded-t bg-stone-800/80 transition group-hover:bg-stone-900"
                      style={{ height: `${Math.max(4, (day.minutes / maxMinutes) * 88)}px` }}
                      title={`${day.dayKey} · ${fmtMinutes(day.minutes)}`}
                    />
                  ) : null}
                </div>
              ))}
            </div>
            <div className="mt-1 flex gap-1">
              {days.map((day) => (
                <div key={day.dayKey} className="flex-1 text-center text-[9px] text-stone-400">
                  {days.length <= 7 ? `周${day.weekday}` : day.day % 5 === 0 ? day.day : ""}
                </div>
              ))}
            </div>
          </div>

          {stats.top.length ? (
            <div>
              <p className="mb-2 text-[11px] font-medium text-stone-400">最长的几段</p>
              <ul className="space-y-1">
                {stats.top.slice(0, 3).map((item) => (
                  <li key={item.id} className="flex items-center gap-2 text-[12px] text-stone-600">
                    <span className="text-stone-400 tabular-nums">{item.dayKey.slice(5)}</span>
                    <span className="truncate">{item.title}</span>
                    <span className="ml-auto shrink-0 tabular-nums text-stone-400">
                      {fmtMinutes(item.minutes)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="py-6 text-center text-[12px] text-stone-400">
              {bounds.label}还没有带时间的事件。给事件写上开始和结束时间，这里才有数。
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
