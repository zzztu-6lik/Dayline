import { useEffect, useRef, useState } from "react";
import { WEEKDAYS, dayKeyOf, fmtTime, monthMatrix, startOfDayMs } from "../../shared/datetime.ts";
import type { DaylineEvent } from "../../shared/types.ts";
import { chipClass } from "../lib/palette.ts";
import { NoteIcon, RepeatIcon } from "./icons.tsx";
import { WeekStrip } from "./WeekStrip.tsx";

interface Props {
  cursorMs: number;
  selectedDayMs: number;
  events: DaylineEvent[];
  onSelectDay: (dayMs: number) => void;
  onAddEvent: (dayMs: number) => void;
  onOpenEvent: (event: DaylineEvent) => void;
}

const MAX_CHIPS = 3;

export function MonthGrid({ cursorMs, selectedDayMs, events, onSelectDay, onAddEvent, onOpenEvent }: Props) {
  const grid = monthMatrix(cursorMs);
  const todayKey = dayKeyOf(Date.now());
  const month = new Date(cursorMs).getMonth();
  const [openWeek, setOpenWeek] = useState<number | null>(null);
  const cursorRef = useRef(cursorMs);

  // 换月就把展开的那周收起来（首次挂载不算换月，别把手动展开的状态冲掉）
  useEffect(() => {
    if (cursorRef.current !== cursorMs) {
      cursorRef.current = cursorMs;
      setOpenWeek(null);
    }
  }, [cursorMs]);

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

  return (
    <div className="overflow-hidden rounded-2xl border border-stone-200 bg-stone-200">
      <div className="grid grid-cols-7 bg-stone-50">
        {WEEKDAYS.map((label, index) => (
          <div
            key={label}
            className={`py-2 text-center text-[11px] font-medium tracking-wide ${
              index >= 5 ? "text-stone-400" : "text-stone-500"
            }`}
          >
            周{label}
          </div>
        ))}
      </div>

      {weeks.map((week, weekIndex) => {
        const open = openWeek === weekIndex;
        return (
          <div key={weekIndex} className="group/week relative mb-px last:mb-0">
            <div className="relative">
              <div className="grid grid-cols-7 gap-px">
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
                      className={`group relative min-h-[96px] cursor-pointer p-1.5 transition-colors ${bg} ${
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

              {/* 悬停整行时冒出来的展开键：不跳页，就地摊开这一周 */}
              <button
                type="button"
                aria-label={open ? "收起这一周" : "展开这一周"}
                title={open ? "收起这一周" : "展开这一周"}
                onClick={() => setOpenWeek(open ? null : weekIndex)}
                className={`absolute right-2 top-1/2 z-10 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-stone-200 bg-white text-stone-500 shadow-sm transition hover:border-stone-900 hover:bg-stone-900 hover:text-white ${
                  open ? "opacity-100" : "opacity-0 focus:opacity-100 group-hover/week:opacity-100"
                }`}
              >
                <span
                  className={`block text-[13px] leading-none transition-transform duration-200 ${
                    open ? "rotate-90" : ""
                  }`}
                >
                  ›
                </span>
              </button>
            </div>

            {open ? (
              <WeekStrip
                days={week}
                byDay={byDay}
                onOpenEvent={onOpenEvent}
                onSelectDay={onSelectDay}
                onCollapse={() => setOpenWeek(null)}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
