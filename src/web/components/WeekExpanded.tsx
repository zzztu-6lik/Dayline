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

/** 拖动时按 15 分钟对齐；拉伸时最短 30 分钟 */
const SNAP_MINUTES = 15;
const MIN_DURATION_MS = 30 * 60_000;

type DragMode = "move" | "start" | "end";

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
    mode: DragMode;
    startX: number;
    startY: number;
    origStart: number;
    origEnd: number;
    pxPerHour: number;
  } | null>(null);
  const dragged = useRef(false);
  const [dragState, setDragState] = useState<{
    id: string;
    mode: DragMode;
    minutes: number;
    pxPerHour: number;
    targetDayMs: number;
    origStart: number;
    origEnd: number;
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

  const onPointerDown = (native: React.PointerEvent, event: DaylineEvent, mode: DragMode = "move") => {
    const ruler = rulerRef.current;
    if (!ruler || native.button !== 0) return;
    native.stopPropagation();
    dragRef.current = {
      id: event.id,
      mode,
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
    setDragState({
      id: drag.id,
      mode: drag.mode,
      minutes,
      pxPerHour: drag.pxPerHour,
      // 拉伸只改时间，不换天
      targetDayMs: drag.mode === "move" ? dayAt(native.clientX) : dayMs,
      origStart: drag.origStart,
      origEnd: drag.origEnd,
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
    if (!drag || !state || !dragged.current) return;
    if (state.mode === "move" && state.minutes === 0) return;
    if (state.mode !== "move" && state.minutes === 0) return;

    const delta = state.minutes * 60_000;
    const target = events.find((item) => item.id === drag.id);
    if (!target) return;

    const dayStart = startOfDayMs(dayMs);
    const earliest = dayStart + DAY_START_HOUR * 3_600_000;
    const latest = dayStart + DAY_END_HOUR * 3_600_000;

    if (state.mode === "start") {
      // 拖上边：改开始时间，结束时间不动，最短 30 分钟
      const nextStart = Math.min(
        Math.max(drag.origStart + delta, earliest),
        drag.origEnd - MIN_DURATION_MS,
      );
      onMove(target, nextStart, drag.origEnd);
      return;
    }

    if (state.mode === "end") {
      // 拖下边：改结束时间，开始时间不动，最短 30 分钟
      const nextEnd = Math.max(
        Math.min(drag.origEnd + delta, latest),
        drag.origStart + MIN_DURATION_MS,
      );
      onMove(target, drag.origStart, nextEnd);
      return;
    }

    // 拖整块：换天 + 换时间
    const duration = drag.origEnd - drag.origStart;
    const targetDayMs = state.targetDayMs ?? dayMs;
    const shifted = startOfDayMs(targetDayMs) + (drag.origStart - dayStart) + delta;
    const dayEarliest = startOfDayMs(targetDayMs) + DAY_START_HOUR * 3_600_000;
    const dayLatest = startOfDayMs(targetDayMs) + DAY_END_HOUR * 3_600_000 - duration;
    const nextStart = Math.min(Math.max(shifted, dayEarliest), dayLatest);
    onMove(target, nextStart, nextStart + duration);
  };

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col border-l border-stone-300">
      <button
        type="button"
        onClick={() => onSelectDay(dayMs)}
        className="flex h-6 shrink-0 items-center gap-1 px-1 text-left hover:bg-stone-50"
      >
        <span className="text-[11px] text-stone-400">{WEEKDAYS[(date.getDay() + 6) % 7]}</span>
        <span
          className={`rounded px-1 text-[12px] font-medium tabular-nums ${
            isToday ? "bg-stone-900 text-white" : "text-stone-600"
          }`}
        >
          {date.getDate()}
        </span>
        {allDayEvents.length ? (
          <span className="ml-auto truncate text-[10px] text-stone-400">{allDayEvents.length} 件全天</span>
        ) : null}
      </button>

      <div className="flex h-5 shrink-0 items-center gap-1 overflow-hidden px-1">
        {allDayEvents.slice(0, 2).map((event) => (
          <button
            key={event.id}
            type="button"
            onClick={() => onOpenEvent(event)}
            title={event.title}
            className="truncate rounded bg-stone-100 px-1 text-[10px] text-stone-600 hover:bg-stone-200"
          >
            {event.title}
          </button>
        ))}
        {allDayEvents.length > 2 ? (
          <span className="text-[10px] text-stone-400">+{allDayEvents.length - 2}</span>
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
              <div className="h-full border-t border-dashed border-stone-300" />
              <button
                type="button"
                aria-label={`${hour}:00 加一件事`}
                title={`${hour}:00 加一件事`}
                onClick={() => onAddAt(dayMs, hour)}
                className="absolute left-0.5 top-1/2 hidden h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-stone-900 text-[12px] leading-none text-white opacity-90 shadow group-hover/hour:flex"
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
          const preview = dragState?.id === event.id ? dragState : null;
          // 拖动整块时原块留在原地变淡；拉伸时原块实时变形
          const lifting = preview?.mode === "move";
          let topPct = Math.max(0, Math.min(97, top));
          let heightPct = height;

          if (preview && preview.mode !== "move") {
            const dayStart = startOfDayMs(dayMs);
            const floor = dayStart + DAY_START_HOUR * 3_600_000;
            const ceiling = dayStart + DAY_END_HOUR * 3_600_000;
            const deltaMs = preview.minutes * 60_000;
            const minPct = (MIN_DURATION_MS / 3_600_000 / HOURS) * 100;

            if (preview.mode === "start") {
              const newStart = Math.min(
                Math.max(preview.origStart + deltaMs, floor),
                preview.origEnd - MIN_DURATION_MS,
              );
              const d = new Date(newStart);
              topPct = Math.max(
                0,
                Math.min(97, ((d.getHours() + d.getMinutes() / 60 - DAY_START_HOUR) / HOURS) * 100),
              );
              heightPct = Math.max(minPct, ((preview.origEnd - newStart) / 3_600_000 / HOURS) * 100);
            } else {
              const newEnd = Math.max(
                Math.min(preview.origEnd + deltaMs, ceiling),
                preview.origStart + MIN_DURATION_MS,
              );
              heightPct = Math.max(
                minPct,
                ((newEnd - preview.origStart) / 3_600_000 / HOURS) * 100,
              );
            }
          }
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
              className={`group/block absolute inset-x-0.5 overflow-hidden rounded border-l-2 px-1.5 text-left text-[11px] leading-[1.2] ${BLOCK_TONE[event.tags[0] ?? "生活"] ?? BLOCK_TONE["生活"]} ${
                lifting
                  ? "cursor-grabbing opacity-30"
                  : preview
                    ? "cursor-ns-resize shadow-lg ring-2 ring-stone-900/25"
                    : "cursor-grab transition hover:brightness-95"
              }`}
              style={{
                top: `${topPct}%`,
                height: `max(18px, ${Math.min(100 - topPct, heightPct)}%)`,
                touchAction: "none",
              }}
            >
              {/* 上下两条可拖拽的边：拖上边改开始，拖下边改结束 */}
              <span
                role="presentation"
                onPointerDown={(native) => onPointerDown(native, event, "start")}
                onPointerMove={onPointerMove}
                onPointerUp={(native) => onPointerUp(native)}
                className="absolute inset-x-0 top-0 z-10 h-1 cursor-ns-resize rounded-t hover:bg-stone-900/30"
              />
              <span
                role="presentation"
                onPointerDown={(native) => onPointerDown(native, event, "end")}
                onPointerMove={onPointerMove}
                onPointerUp={(native) => onPointerUp(native)}
                className="absolute inset-x-0 bottom-0 z-10 h-1 cursor-ns-resize rounded-b hover:bg-stone-900/30"
              />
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
          className="pointer-events-none fixed z-50 w-[160px] rounded-lg border border-stone-700 bg-stone-900/95 px-2 py-1.5 text-white shadow-2xl"
          style={{ left: dragState.x + 14, top: dragState.y - 18 }}
        >
          <p className="text-[11px] font-medium text-amber-300">
            {dragState.mode === "move"
              ? `${WEEKDAYS[(new Date(dragState.targetDayMs).getDay() + 6) % 7]} ${fmtTime(
                  startOfDayMs(dragState.targetDayMs) +
                    (dragState.origStart - startOfDayMs(dayMs)) +
                    dragState.minutes * 60_000,
                )}`
              : dragState.mode === "start"
                ? `开始 ${fmtTime(
                    Math.min(
                      dragState.origStart + dragState.minutes * 60_000,
                      dragState.origEnd - MIN_DURATION_MS,
                    ),
                  )}`
                : `结束 ${fmtTime(
                    Math.max(
                      dragState.origEnd + dragState.minutes * 60_000,
                      dragState.origStart + MIN_DURATION_MS,
                    ),
                  )}`}
          </p>
          <p className="mt-0.5 truncate text-[12px]">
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
              className="absolute right-1 -translate-y-1/2 text-[10px] tabular-nums text-stone-400"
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
