import { useEffect, useRef, useState } from "react";
import type { DaylineEvent } from "../../shared/types.ts";
import { dateLabel, fmtTime } from "../../shared/datetime.ts";
import { api } from "../lib/api.ts";

interface Props {
  onPick: (event: DaylineEvent) => void;
}

/** 头部搜索：标题和备注里找，点结果跳过去 */
export function SearchBox({ onPick }: Props) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DaylineEvent[]>([]);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const text = query.trim();
    if (!text) {
      setResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void api
        .search(text)
        .then((res) => setResults(res.events))
        .catch(() => setResults([]));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  return (
    <div ref={box} className="relative">
      <input
        className="h-8 w-40 rounded-lg border border-stone-200 bg-white px-2.5 text-[13px] text-stone-700 outline-none transition placeholder:text-stone-400 hover:border-stone-300 focus:w-56 focus:border-stone-400 focus:ring-2 focus:ring-stone-900/10"
        placeholder="搜日程…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setQuery("");
            setOpen(false);
          }
          if (event.key === "Enter" && results[0]) {
            onPick(results[0]);
            setQuery("");
            setOpen(false);
          }
        }}
      />

      {open && query.trim() ? (
        <div className="absolute right-0 top-9 z-30 w-[340px] overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xl">
          {results.length === 0 ? (
            <p className="px-3 py-3 text-[12px] text-stone-400">没有匹配的日程</p>
          ) : (
            <ul className="max-h-[320px] overflow-y-auto">
              {results.map((event) => (
                <li key={event.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-stone-50"
                    onClick={() => {
                      onPick(event);
                      setQuery("");
                      setOpen(false);
                    }}
                  >
                    <span className="shrink-0 text-[11px] tabular-nums text-stone-400">
                      {dateLabel(event.startMs)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[12px] text-stone-700">
                      {event.title}
                    </span>
                    <span className="shrink-0 text-[11px] text-stone-400">
                      {event.allDay ? "全天" : fmtTime(event.startMs)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
