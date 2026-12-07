import { useEffect, useRef, useState } from "react";
import {
  WEEKDAYS,
  dayKeyOf,
  fmtTime,
  monthMatrix,
  startOfDayMs,
} from "../../shared/datetime.ts";
import type { DaylineEvent } from "../../shared/types.ts";
import { chipClass } from "../lib/palette.ts";
import { NoteIcon, RepeatIcon } from "./icons.tsx";
import { WeekExpanded } from "./WeekExpanded.tsx";

interface Props {
  cursorMs: number;
  selectedDayMs: number;
  events: DaylineEvent[];
  onSelectDay: (dayMs: number) => void;
  onAddEvent: (dayMs: number) => void;
  onAddAt: (dayMs: number, hour: number) => void;
  onMoveEvent: (event: DaylineEvent, startMs: number, endMs: number) => void;
  onOpenEvent: (event: DaylineEvent) => void;
  /** 滚轮翻月：1 = 下一月，-1 = 上一月 */
  onShiftMonth: (delta: number) => void;
}

const MAX_CHIPS = 3;

export function MonthGrid({
  cursorMs,
  selectedDayMs,
  events,
  onSelectDay,
  onAddEvent,
  onAddAt,
  onMoveEvent,
  onOpenEvent,
  onShiftMonth,
}: Props) {
  const grid = monthMatrix(cursorMs);
  const todayKey = dayKeyOf(Date.now());
  const month = new Date(cursorMs).getMonth();
  const [openWeek, setOpenWeek] = useState<number | null>(null);
  const cursorRef = useRef(cursorMs);
  /** 翻页方向：1 = 下一月（往上错峰进场），-1 = 上一月 */
  const [direction, setDirection] = useState(1);
  const monthKey = `${new Date(cursorMs).getFullYear()}-${month}`;

  // 换月就收起（首次挂载不算换月），并记下往哪个方向翻的
  useEffect(() => {
    if (cursorRef.current !== cursorMs) {
      setDirection(cursorMs > cursorRef.current ? 1 : -1);
      cursorRef.current = cursorMs;
      setOpenWeek(null);
    }
  }, [cursorMs]);

  // 滚轮翻月：只在鼠标位于日历卡片内时接管，300ms 内只翻一次
  const cardRef = useRef<HTMLDivElement>(null);
  const wheelLock = useRef(0);
  useEffect(() => {
    const element = cardRef.current;
    if (!element) return;
    const onWheel = (native: WheelEvent) => {
      if (openWeek !== null) return; // 展开时滚轮不翻月
      if (Math.abs(native.deltaY) < 8) return;
      const now = Date.now();
      native.preventDefault();
      if (now - wheelLock.current < 300) return;
      wheelLock.current = now;
      onShiftMonth(native.deltaY > 0 ? 1 : -1);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [openWeek, onShiftMonth]);

  const byDay = new Map<string, DaylineEvent[]>();
  for (const event of events) {
    const list = byDay.get(event.dayKey);
    if (list) list.push(event);
    else byDay.set(event.dayKey, [event]);
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.startMs - b.startMs;
    });
  }

  const weeks: number[][] = [];
  for (let i = 0; i < grid.length; i += 7) weeks.push(grid.slice(i, i + 7));

  const focused = openWeek;
  const rows = weeks
    .map((_, index) => (focused === null ? "1fr" : index === focused ? "1fr" : "0fr"))
    .join(" ");

  return (
    <div className="relative">
      <div
        ref={cardRef}
        className="overflow-hidden rounded-2xl border border-stone-200 bg-white transition-[height] duration-300 ease-out"
        style={{ height: focused === null ? "clamp(620px, calc(100vh - 200px), 860px)" : "calc(100vh - 170px)" }}
      >
      {/* 表头：平时是星期，展开时换成这一周的信息 + 返回 */}
      {focused === null ? (
        <div className="grid h-9 grid-cols-7 border-b border-stone-200 bg-stone-50">
          {WEEKDAYS.map((label, index) => (
            <div
              key={label}
              className={`flex items-center justify-center text-[11px] font-medium tracking-wide ${
                index >= 5 ? "text-stone-400" : "text-stone-500"
              }`}
            >
              周{label}
            </div>
          ))}
        </div>
      ) : (
        <div className="flex h-9 items-center justify-between border-b border-stone-200 bg-stone-50 px-3">
          <p className="text-[11px] text-stone-500">
            {(() => {
              const first = new Date(weeks[focused][0]);
              const last = new Date(weeks[focused][6]);
              const count = weeks[focused].reduce(
                (sum, day) => sum + (byDay.get(dayKeyOf(day))?.length ?? 0),
                0,
              );
              return `${first.getMonth() + 1} 月 ${first.getDate()} 日 – ${last.getMonth() + 1} 月 ${last.getDate()} 日 · 共 ${count} 件事`;
            })()}
          </p>
          <button
            type="button"
            onClick={() => setOpenWeek(null)}
            className="rounded-md px-2 py-0.5 text-[11px] text-stone-500 hover:bg-stone-200 hover:text-stone-900"
          >
            ← 返回月视图
          </button>
        </div>
      )}

      {/* 行高用 fr 动画：展开那行吃掉其他五行的空间 */}
      <div
        key={monthKey}
        className="grid transition-[grid-template-rows] duration-300 ease-out"
        style={{
          gridTemplateRows: rows,
          height: `calc(100% - ${36}px)`,
        }}
      >
        {weeks.map((week, weekIndex) => {
          const open = focused === weekIndex;
          return (
            <div
              key={weekIndex}
              style={{ animationDelay: `${weekIndex * 30}ms` }}
              className={`group/week relative min-h-0 ${open ? "" : "overflow-hidden"} ${
                focused === null ? (direction > 0 ? "month-row-next" : "month-row-prev") : ""
              }`}
            >
              {open ? (
                <WeekExpanded
                  weekDays={week}
                  byDay={byDay}
                  onOpenEvent={onOpenEvent}
                  onAddAt={onAddAt}
                  onSelectDay={onSelectDay}
                  onMove={onMoveEvent}
                />
              ) : (
                <>
                  <div className="grid h-full grid-cols-7 gap-px bg-stone-300">
                    {week.map((dayMs) => {
                      const key = dayKeyOf(dayMs);
                      const dayEvents = byDay.get(key) ?? [];
                      const inMonth = new Date(dayMs).getMonth() === month;
                      const isToday = key === todayKey;
                      const isSelected = startOfDayMs(selectedDayMs) === dayMs;
                      const bg = isToday
                        ? "bg-indigo-50/40"
                        : inMonth
                          ? "bg-white hover:bg-stone-50"
                          : "bg-stone-50/70 hover:bg-stone-100/70";

                      return (
                        <div
                          key={key}
                          onClick={() => onSelectDay(dayMs)}
                          className={`group relative cursor-pointer overflow-hidden p-1.5 transition-colors ${bg} ${
                            isSelected ? "ring-2 ring-inset ring-stone-900/60" : ""
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between">
                            <span
                              className={
                                isToday
                                  ? "flex h-6 min-w-6 items-center justify-center rounded-full bg-stone-900 px-1.5 text-[11px] font-semibold text-white"
                                  : `px-1 text-[11px] font-medium tabular-nums ${
                                      inMonth ? "text-stone-500" : "text-stone-300"
                                    }`
                              }
                            >
                              {new Date(dayMs).getDate()}
                            </span>
                            <button
                              type="button"
                              aria-label="在这一天添加事件"
                              onClick={(event) => {
                                event.stopPropagation();
                                onAddEvent(dayMs);
                              }}
                              className="hidden h-5 w-5 items-center justify-center rounded-md text-sm leading-none text-stone-400 hover:bg-stone-200 hover:text-stone-700 group-hover:flex"
                            >
                              +
                            </button>
                          </div>

                          <div className="space-y-[3px]">
                            {dayEvents.slice(0, MAX_CHIPS).map((event) => (
                              <button
                                key={event.id}
                                type="button"
                                onClick={(native) => {
                                  native.stopPropagation();
                                  onOpenEvent(event);
                                }}
                                className={chipClass(event)}
                                title={event.title}
                              >
                                <span className="shrink-0 tabular-nums opacity-60">
                                  {event.allDay ? "·" : fmtTime(event.startMs)}
                                </span>
                                <span className="truncate">{event.title}</span>
                                {event.seriesId || event.notePath ? (
                                  <span className="ml-auto flex shrink-0 items-center gap-0.5">
                                    {event.seriesId ? <RepeatIcon className="h-3 w-3 opacity-35" /> : null}
                                    {event.notePath ? <NoteIcon className="h-3 w-3 opacity-40" /> : null}
                                  </span>
                                ) : null}
                              </button>
                            ))}
                            {dayEvents.length > MAX_CHIPS ? (
                              <div className="px-1.5 text-[11px] text-stone-400">
                                +{dayEvents.length - MAX_CHIPS} 个
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          );
        })}
        </div>
      </div>

      {/* 展开键放在卡片外侧的竖向轨道里，绝不压在事件条上 */}
      {focused === null ? (
        <div
          className="absolute -right-8 top-9 flex w-8 flex-col"
          style={{ height: "calc(100% - 36px)" }}
        >
          {weeks.map((_, weekIndex) => (
            <button
              key={weekIndex}
              type="button"
              aria-label="展开这一周"
              title="展开这一周"
              onClick={() => setOpenWeek(weekIndex)}
              className="group/chev flex flex-1 items-center justify-center"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full text-[13px] leading-none text-stone-300 transition group-hover/chev:bg-stone-900 group-hover/chev:text-white">
                ›
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
