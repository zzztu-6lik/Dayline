import { dateLabel, fmtTime, relativeDayLabel } from "../../shared/datetime.ts";
import type { DaylineEvent } from "../../shared/types.ts";
import { dotClass, sourceLabel } from "../lib/palette.ts";
import { NoteIcon, RepeatIcon } from "./icons.tsx";

interface Props {
  dayMs: number;
  events: DaylineEvent[];
  overdue: DaylineEvent[];
  onAdd: () => void;
  onOpen: (event: DaylineEvent) => void;
  onToggle: (event: DaylineEvent) => void;
  onOpenNote: (event: DaylineEvent) => void;
}

export function DayPanel({ dayMs, events, overdue, onAdd, onOpen, onToggle, onOpenNote }: Props) {
  return (
    <div className="card sticky top-24 flex max-h-[calc(100vh-8rem)] flex-col p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wide text-stone-400">
            {relativeDayLabel(dayMs)}
          </p>
          <h2 className="mt-0.5 text-[15px] font-semibold tracking-tight">{dateLabel(dayMs)}</h2>
        </div>
        <button type="button" onClick={onAdd} className="btn btn-outline h-8 shrink-0 px-2.5 text-xs">
          + 添加
        </button>
      </div>

      <div className="mt-3 flex-1 overflow-y-auto pr-1">
        {events.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-200 px-4 py-10 text-center">
            <p className="text-sm text-stone-500">这一天还空着</p>
            <p className="mt-1 text-xs text-stone-400">
              点上面的「添加」，或从对话里导入待办
            </p>
          </div>
        ) : (
          <ul className="space-y-0.5">
            {events.map((event) => {
              const done = event.status === "done";
              return (
                <li key={event.id} className="group flex gap-2.5 rounded-xl px-1.5 py-2 hover:bg-stone-50">
                  <button
                    type="button"
                    onClick={() => onToggle(event)}
                    aria-label={done ? "标记为未完成" : "标记为完成"}
                    className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition ${
                      done
                        ? "border-stone-900 bg-stone-900 text-[10px] text-white"
                        : "border-stone-300 hover:border-stone-500"
                    }`}
                  >
                    {done ? "✓" : ""}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpen(event)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-baseline gap-2">
                      <span className="w-10 shrink-0 text-[11px] tabular-nums text-stone-400">
                        {event.allDay ? "全天" : fmtTime(event.startMs)}
                      </span>
                      <span
                        className={`truncate text-[13px] leading-5 ${
                          done ? "text-stone-400 line-through" : "text-stone-800"
                        }`}
                      >
                        {event.title}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 pl-12">
                      <span className={`h-1.5 w-1.5 rounded-full ${dotClass(event)}`} />
                      <span className="text-[11px] text-stone-400">
                        {sourceLabel(event.source)}
                        {event.allDay ? "" : ` · 至 ${fmtTime(event.endMs)}`}
                      </span>
                      {event.seriesId ? (
                        <RepeatIcon className="h-3 w-3 text-stone-300" />
                      ) : null}
                    </div>
                    {event.notes ? (
                      <p className="mt-1 truncate pl-12 text-[11px] text-stone-400">{event.notes}</p>
                    ) : null}
                  </button>

                  {event.notePath ? (
                    <button
                      type="button"
                      onClick={() => onOpenNote(event)}
                      title="打开学习笔记"
                      className="mt-0.5 shrink-0 rounded-md p-1 text-stone-400 transition hover:bg-stone-200 hover:text-stone-700"
                    >
                      <NoteIcon className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {overdue.length > 0 ? (
          <div className="mt-4 border-t border-stone-100 pt-3">
            <p className="mb-2 text-[11px] font-medium text-stone-400">
              逾期未完成 · {overdue.length}
            </p>
            <ul className="space-y-1">
              {overdue.map((event) => (
                <li key={event.id}>
                  <button
                    type="button"
                    onClick={() => onOpen(event)}
                    className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-red-50/60"
                  >
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-400" />
                    <span className="truncate text-[12px] text-stone-600">{event.title}</span>
                    <span className="ml-auto shrink-0 text-[10px] tabular-nums text-stone-400">
                      {event.dayKey.slice(5)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
