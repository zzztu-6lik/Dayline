import { useRef, useState } from "react";
import { WEEKDAYS, dayKeyOf, fmtTime, startOfDayMs } from "../../shared/datetime.ts";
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
  weekDays: number[];
  /** 七个日列的容器，用来按鼠标横坐标算目标列 */
  rowRef: React.RefObject<HTMLDivElement | null>;
  onOpenEvent: (event: DaylineEvent) => void;
  onAddAt: (dayMs: number, hour: number) => void;
  onSelectDay: (dayMs: number) => void;
  onMove: (event: DaylineEvent, startMs: number, endMs: number) => void;
}

/** 拖动时按 15 分钟对齐 */
const SNAP_MINUTES = 15;

function DayColumn({
  dayMs,
  events,
  weekDays,
  rowRef,
  onOpenEvent,
  onAddAt,
  onSelectDay,
  onMove,
}: DayColumnProps) {
  const key = dayKeyOf(dayMs);
  const isToday = key === dayKeyOf(Date.now());
  const date = new Date(dayMs);
  const allDayEvents = events.filter((e) => e.allDay);
  const timedEvents = events.filter((e) => !e.allDay);

  const rulerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origStart: number;
    origEnd: number;
    pxPerHour: number;
  } | null>(null);
  const dragged = useRef(false);
  const [dragState, setDragState] = useState<{
    id: string;
    minutes: number;
    pxPerHour: number;
    targetDayMs: number;
    /** 鼠标的视口坐标，幽灵卡跟着它走 */
    x: number;
    y: number;
  } | null>(null);

  /** 鼠标横坐标落在哪一列，返回那天的 dayMs */
  const dayAt = (clientX: number): number => {
    const rect = rowRef.current?.getBoundingClientRect();
    if (!rect) return dayMs;
    const ratio = (clientX - rect.left) / rect.width;
    const index = Math.min(weekDays.length - 1, Math.max(0, Math.floor(ratio * weekDays.length)));
    return weekDays[index] ?? dayMs;
  };

  const onPointerDown = (native: React.PointerEvent, event: DaylineEvent) => {
    const ruler = rulerRef.current;
    if (!ruler || native.button !== 0) return;
    dragRef.current = {
      id: event.id,
      startX: native.clientX,
      startY: native.clientY,
      origStart: event.startMs,
      origEnd: event.endMs,
      pxPerHour: ruler.clientHeight / HOURS,
    };
    dragged.current = false;
    (native.currentTarget as HTMLElement).setPointerCapture(native.pointerId);
  };

  const onPointerMove = (native: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dy = native.clientY - drag.startY;
    if (Math.abs(dy) < 4 && Math.abs(native.clientX - drag.startX) < 4) return;
    dragged.current = true;
    const rawMinutes = (dy / drag.pxPerHour) * 60;
    const minutes = Math.round(rawMinutes / SNAP_MINUTES) * SNAP_MINUTES;
    const targetDayMs = dayAt(native.clientX);
    setDragState({
      id: drag.id,
      minutes,
      pxPerHour: drag.pxPerHour,
      targetDayMs,
      x: native.clientX,
      y: native.clientY,
    });
  };

  const onPointerUp = (native: React.PointerEvent) => {
    const drag = dragRef.current;
    dragRef.current = null;
    const state = dragState;
    setDragState(null);
    (native.currentTarget as HTMLElement).releasePointerCapture(native.pointerId);
    if (!drag || !state || !dragged.current || state.minutes === 0) return;

    const delta = state.minutes * 60_000;
    const duration = drag.origEnd - drag.origStart;
    // 目标那天的同一时刻；跨天时保持原来的时间点
    const targetDayMs = state.targetDayMs ?? dayMs;
    const shifted = startOfDayMs(targetDayMs) + (drag.origStart - startOfDayMs(dayMs)) + delta;
    // 别把事件拖出 07:00–23:00
    const earliest = startOfDayMs(targetDayMs) + DAY_START_HOUR * 3_600_000;
    const latest = startOfDayMs(targetDayMs) + DAY_END_HOUR * 3_600_000 - duration;
    const nextStart = Math.min(Math.max(shifted, earliest), latest);
    const target = events.find((item) => item.id === drag.id);
    if (target) onMove(target, nextStart, nextStart + duration);
  };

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

      <div className="relative min-h-0 flex-1" ref={rulerRef}>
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
          // 拖动中被拿起的那一条留在原地变淡，真正跟手的是下面的幽灵卡
          const moving = dragState?.id === event.id;
          const topPct = Math.max(0, Math.min(97, top));
          return (
            <button
              key={event.id}
              type="button"
              onPointerDown={(native) => onPointerDown(native, event)}
              onPointerMove={onPointerMove}
              onPointerUp={(native) => onPointerUp(native)}
              onClick={() => {
                if (dragged.current) {
                  dragged.current = false;
                  return;
                }
                onOpenEvent(event);
              }}
              title={`${fmtTime(event.startMs)}–${fmtTime(event.endMs)} ${event.title}${
                event.notes ? `\n${event.notes}` : ""
              }\n拖动可以改时间`}
              className={`absolute inset-x-0.5 overflow-hidden rounded border-l-2 px-1 text-left text-[9px] leading-[1.15] ${BLOCK_TONE[event.tags[0] ?? "生活"] ?? BLOCK_TONE["生活"]} ${
                moving
                  ? "cursor-grabbing opacity-30"
                  : "transition hover:brightness-95"
              }`}
              style={{
                top: `${topPct}%`,
                height: `max(18px, ${Math.min(100 - topPct, height)}%)`,
                touchAction: "none",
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

      {/* 幽灵卡：跟着鼠标走，横向纵向都能看到落点 */}
      {dragState ? (
        <div
          className="pointer-events-none fixed z-50 w-[150px] rounded-lg border border-stone-700 bg-stone-900/95 px-2 py-1.5 text-white shadow-2xl"
          style={{ left: dragState.x + 14, top: dragState.y - 18 }}
        >
          <p className="text-[10px] font-medium text-amber-300">
            {WEEKDAYS[(new Date(dragState.targetDayMs).getDay() + 6) % 7]}{" "}
            {fmtTime(
              startOfDayMs(dragState.targetDayMs) +
                (timedEvents.find((e) => e.id === dragState.id)?.startMs ?? dayMs) -
                startOfDayMs(dayMs) +
                dragState.minutes * 60_000,
            )}
          </p>
          <p className="mt-0.5 truncate text-[11px]">
            {timedEvents.find((e) => e.id === dragState.id)?.title ?? ""}
          </p>
        </div>
      ) : null}
    </div>
  );
}

interface Props {
  weekDays: number[];
  byDay: Map<string, DaylineEvent[]>;
  onOpenEvent: (event: DaylineEvent) => void;
  onAddAt: (dayMs: number, hour: number) => void;
  onSelectDay: (dayMs: number) => void;
  onMove: (event: DaylineEvent, startMs: number, endMs: number) => void;
}

/** 展开后占满日历区的那一周：左边刻度 + 七天时间轴 */
export function WeekExpanded({ weekDays, byDay, onOpenEvent, onAddAt, onSelectDay, onMove }: Props) {
  const rowRef = useRef<HTMLDivElement>(null);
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

      {/* 七天列的容器：拖拽时按鼠标横坐标算落在哪一列 */}
      <div className="flex h-full min-w-0 flex-1" ref={rowRef}>
        {weekDays.map((day) => (
          <div key={day} className="min-w-0 flex-1">
            <DayColumn
              dayMs={day}
              events={byDay.get(dayKeyOf(day)) ?? []}
              weekDays={weekDays}
              rowRef={rowRef}
              onOpenEvent={onOpenEvent}
              onAddAt={onAddAt}
              onSelectDay={onSelectDay}
              onMove={onMove}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
