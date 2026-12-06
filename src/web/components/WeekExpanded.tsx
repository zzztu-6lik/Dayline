import { WEEKDAYS, dayKeyOf, fmtTime } from "../../shared/datetime.ts";
import type { DaylineEvent } from "../../shared/types.ts";

/** 展开后固定显示的工作时段；范围写死用户才能在任何时候加点 */
export const DAY_START_HOUR = 7;
export const DAY_END_HOUR = 23;
const HOURS = DAY_END_HOUR - DAY_START_HOUR;

const BLOCK_TONE: Record<string, string> = {
  求职: "border-indigo-400 bg-indigo-50 text-indigo-900",
  学习: "border-amber-400 bg-amber-50 text-amber-900",
  生活: "border-stone-400 bg-stone-100 text-stone-700",
};

interface DayColumnProps {
  dayMs: number;
  events: DaylineEvent[];
  onOpenEvent: (event: DaylineEvent) => void;
  onAddAt: (dayMs: number, hour: number) => void;
  onSelectDay: (dayMs: number) => void;
}

function DayColumn({ dayMs, events, onOpenEvent, onAddAt, onSelectDay }: DayColumnProps) {
  const key = dayKeyOf(dayMs);
  const isToday = key === dayKeyOf(Date.now());
  const date = new Date(dayMs);
  const allDayEvents = events.filter((e) => e.allDay);
  const timedEvents = events.filter((e) => !e.allDay);

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col border-l border-stone-100">
      <button
        type="button"
        onClick={() => onSelectDay(dayMs)}
        className="flex h-6 shrink-0 items-center gap-1 px-1 text-left hover:bg-stone-50"
      >
        <span className="text-[10px] text-stone-400">{WEEKDAYS[(date.getDay() + 6) % 7]}</span>
        <span
          className={`rounded px-1 text-[11px] font-medium tabular-nums ${
            isToday ? "bg-stone-900 text-white" : "text-stone-600"
          }`}
        >
          {date.getDate()}
        </span>
        {allDayEvents.length ? (
          <span className="ml-auto truncate text-[9px] text-stone-400">{allDayEvents.length} 件全天</span>
        ) : null}
      </button>

      <div className="flex h-5 shrink-0 items-center gap-1 overflow-hidden px-1">
        {allDayEvents.slice(0, 2).map((event) => (
          <button
            key={event.id}
            type="button"
            onClick={() => onOpenEvent(event)}
            title={event.title}
            className="truncate rounded bg-stone-100 px-1 text-[9px] text-stone-600 hover:bg-stone-200"
          >
            {event.title}
          </button>
        ))}
        {allDayEvents.length > 2 ? (
          <span className="text-[9px] text-stone-400">+{allDayEvents.length - 2}</span>
        ) : null}
      </div>

      <div className="relative min-h-0 flex-1">
        {Array.from({ length: HOURS }, (_, i) => {
          const hour = DAY_START_HOUR + i;
          return (
            <div
              key={hour}
              className="group/hour absolute inset-x-0"
              style={{ top: `${(i / HOURS) * 100}%`, height: `${100 / HOURS}%` }}
            >
              <div className="h-full border-t border-dashed border-stone-100" />
              <button
                type="button"
                aria-label={`${hour}:00 加一件事`}
                title={`${hour}:00 加一件事`}
                onClick={() => onAddAt(dayMs, hour)}
                className="absolute left-0.5 top-1/2 hidden h-4 w-4 -translate-y-1/2 items-center justify-center rounded-full bg-stone-900 text-[10px] leading-none text-white opacity-90 shadow group-hover/hour:flex"
              >
                +
              </button>
            </div>
          );
        })}

        {timedEvents.map((event) => {
          const start = new Date(event.startMs);
          const startDecimal = start.getHours() + start.getMinutes() / 60;
          const top = ((startDecimal - DAY_START_HOUR) / HOURS) * 100;
          const hours = Math.max(0.25, (event.endMs - event.startMs) / 3_600_000);
          const height = (hours / HOURS) * 100;
          return (
            <button
              key={event.id}
              type="button"
              onClick={() => onOpenEvent(event)}
              title={`${fmtTime(event.startMs)}–${fmtTime(event.endMs)} ${event.title}${
                event.notes ? `\n${event.notes}` : ""
              }`}
              className={`absolute inset-x-0.5 overflow-hidden rounded border-l-2 px-1 text-left text-[9px] leading-[1.15] transition hover:brightness-95 ${BLOCK_TONE[event.tags[0] ?? "生活"] ?? BLOCK_TONE["生活"]}`}
              style={{
                top: `${Math.max(0, Math.min(97, top))}%`,
                height: `max(18px, ${Math.min(100 - Math.max(0, top), height)}%)`,
              }}
            >
              <span className="block truncate font-medium" style={{ minHeight: 0 }}>
                {event.title}
              </span>
              <span className="block truncate opacity-60">
                {fmtTime(event.startMs)}
                {event.seriesId ? " ↻" : ""}
                {event.notePath ? " ▤" : ""}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface Props {
  weekDays: number[];
  byDay: Map<string, DaylineEvent[]>;
  onOpenEvent: (event: DaylineEvent) => void;
  onAddAt: (dayMs: number, hour: number) => void;
  onSelectDay: (dayMs: number) => void;
}

/** 展开后占满日历区的那一周：左边刻度 + 七天时间轴 */
export function WeekExpanded({ weekDays, byDay, onOpenEvent, onAddAt, onSelectDay }: Props) {
  return (
    <div className="flex h-full">
      <div className="flex w-9 shrink-0 flex-col">
        <div className="h-11 shrink-0" />
        <div className="relative flex-1">
          {/* 只标到最后一个整点前，否则末尾那个数字会被下边缘切掉一半 */}
          {Array.from({ length: HOURS }, (_, i) => (
            <div
              key={i}
              className="absolute right-1 -translate-y-1/2 text-[9px] tabular-nums text-stone-400"
              style={{ top: `${(i / HOURS) * 100}%` }}
            >
              {String(DAY_START_HOUR + i).padStart(2, "0")}
            </div>
          ))}
        </div>
      </div>

      {weekDays.map((day) => (
        <div key={day} className="min-w-0 flex-1">
          <DayColumn
            dayMs={day}
            events={byDay.get(dayKeyOf(day)) ?? []}
            onOpenEvent={onOpenEvent}
            onAddAt={onAddAt}
            onSelectDay={onSelectDay}
          />
        </div>
      ))}
    </div>
  );
}
