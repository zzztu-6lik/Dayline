import { WEEKDAYS, dayKeyOf, fmtTime } from "../../shared/datetime.ts";
import type { DaylineEvent } from "../../shared/types.ts";
import { NoteIcon } from "./icons.tsx";

interface Props {
  days: number[];
  byDay: Map<string, DaylineEvent[]>;
  onOpenEvent: (event: DaylineEvent) => void;
  onSelectDay: (dayMs: number) => void;
  onCollapse: () => void;
}

const HOUR_PX = 22;
const GUTTER = 34;

const BLOCK_TONE: Record<string, string> = {
  求职: "border-indigo-300 bg-indigo-50 text-indigo-900",
  学习: "border-amber-300 bg-amber-50 text-amber-900",
  生活: "border-stone-300 bg-stone-100 text-stone-700",
};

function toneOf(event: DaylineEvent): string {
  return BLOCK_TONE[event.tags[0] ?? "生活"] ?? BLOCK_TONE["生活"];
}

/** 展开的那一周：左边一条时间轴，右边七天并排，事件按时长画出高度 */
export function WeekStrip({ days, byDay, onOpenEvent, onSelectDay, onCollapse }: Props) {
  const todayKey = dayKeyOf(Date.now());

  const timed = days.flatMap((day) => (byDay.get(dayKeyOf(day)) ?? []).filter((e) => !e.allDay));
  const earliest = timed.length ? Math.min(...timed.map((e) => new Date(e.startMs).getHours())) : 9;
  const latest = timed.length
    ? Math.max(
        ...timed.map((e) => {
          const end = new Date(e.endMs);
          return end.getHours() + (end.getMinutes() > 0 ? 1 : 0);
        }),
      )
    : 18;

  const startHour = Math.max(6, Math.min(9, earliest - 1));
  const endHour = Math.min(24, Math.max(startHour + 4, latest + 1));
  const height = (endHour - startHour) * HOUR_PX;
  const total = days.reduce((sum, day) => sum + (byDay.get(dayKeyOf(day))?.length ?? 0), 0);

  const first = new Date(days[0]);
  const last = new Date(days[6]);
  const label = `${first.getMonth() + 1} 月 ${first.getDate()} 日 – ${last.getMonth() + 1} 月 ${last.getDate()} 日`;

  return (
    <div className="animate-in bg-white px-3 pb-3 pt-2">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[11px] text-stone-400">
          {label} · 共 {total} 件事
        </p>
        <button
          type="button"
          onClick={onCollapse}
          className="rounded-md px-1.5 py-0.5 text-[11px] text-stone-400 hover:bg-stone-100 hover:text-stone-700"
        >
          收起
        </button>
      </div>

      <div className="flex" style={{ height: height + 44 }}>
        {/* 时间刻度 */}
        <div className="relative shrink-0" style={{ width: GUTTER, height }}>
          {Array.from({ length: endHour - startHour + 1 }, (_, i) => (
            <div
              key={i}
              className="absolute right-2 -translate-y-1/2 text-[9px] tabular-nums text-stone-300"
              style={{ top: i * HOUR_PX }}
            >
              {String(startHour + i).padStart(2, "0")}
            </div>
          ))}
        </div>

        {days.map((day) => {
          const key = dayKeyOf(day);
          const list = byDay.get(key) ?? [];
          const allDayEvents = list.filter((e) => e.allDay);
          const timedEvents = list.filter((e) => !e.allDay);
          const date = new Date(day);
          const isToday = key === todayKey;

          return (
            <div key={key} className="flex min-w-0 flex-1 flex-col border-l border-stone-100 pl-1">
              <button
                type="button"
                onClick={() => onSelectDay(day)}
                className="mb-1 flex items-baseline gap-1 rounded px-1 text-left hover:bg-stone-50"
              >
                <span className="text-[10px] text-stone-400">{WEEKDAYS[(date.getDay() + 6) % 7]}</span>
                <span
                  className={`text-[11px] font-medium tabular-nums ${
                    isToday ? "rounded bg-stone-900 px-1 text-white" : "text-stone-600"
                  }`}
                >
                  {date.getDate()}
                </span>
              </button>

              <div className="mb-1 min-h-[14px] space-y-0.5">
                {allDayEvents.map((event) => (
                  <button
                    key={event.id}
                    type="button"
                    onClick={() => onOpenEvent(event)}
                    className="flex w-full items-center gap-0.5 truncate rounded bg-stone-100 px-1 py-0.5 text-left text-[9px] text-stone-600 hover:bg-stone-200"
                    title={event.title}
                  >
                    <span className="truncate">{event.title}</span>
                    {event.notePath ? <NoteIcon className="ml-auto h-2 w-2 shrink-0 opacity-40" /> : null}
                  </button>
                ))}
              </div>

              <div className="relative flex-1" style={{ height }}>
                {Array.from({ length: endHour - startHour }, (_, i) => (
                  <div
                    key={i}
                    className="absolute inset-x-0 border-t border-dashed border-stone-100"
                    style={{ top: i * HOUR_PX }}
                  />
                ))}

                {timedEvents.map((event) => {
                  const start = new Date(event.startMs);
                  const top = Math.max(
                    0,
                    (start.getHours() + start.getMinutes() / 60 - startHour) * HOUR_PX,
                  );
                  const hours = Math.max(0.4, (event.endMs - event.startMs) / 3_600_000);
                  const blockHeight = Math.max(27, hours * HOUR_PX);
                  return (
                    <button
                      key={event.id}
                      type="button"
                      onClick={() => onOpenEvent(event)}
                      title={`${fmtTime(event.startMs)}–${fmtTime(event.endMs)} ${event.title}${
                        event.notes ? `\n${event.notes}` : ""
                      }`}
                      className={`absolute inset-x-0 overflow-hidden rounded border-l-2 px-1 text-left text-[9px] leading-[1.2] transition hover:brightness-95 ${toneOf(event)}`}
                      style={{ top, height: blockHeight }}
                    >
                      <span className="block truncate font-medium">{event.title}</span>
                      <span className="block truncate opacity-60">
                        {fmtTime(event.startMs)}
                        {event.seriesId ? " ↻" : ""}
                        {event.notePath ? " 📄" : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
