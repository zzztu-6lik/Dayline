import { useEffect, useRef, useState } from "react";

interface Props {
  cursorMs: number;
  label: string;
  /** 选完以后回传那一年的那个月的 1 号 */
  onPick: (year: number, month: number) => void;
}

/** 点标题选年月：省得点十几次箭头 */
export function MonthPicker({ cursorMs, label, onPick }: Props) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(() => new Date(cursorMs).getFullYear());
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setYear(new Date(cursorMs).getFullYear());
  }, [open, cursorMs]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const currentMonth = new Date(cursorMs).getMonth();

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="group flex items-center gap-1.5 rounded-lg px-1 text-left transition hover:bg-stone-100"
        title="点这里选年月"
      >
        <span className="text-[22px] font-semibold tracking-tight text-stone-900">{label}</span>
        <span className="text-[11px] text-stone-400 transition group-hover:text-stone-600">▾</span>
      </button>

      {open ? (
        <div className="absolute left-0 top-9 z-40 w-[248px] rounded-xl border border-stone-200 bg-white p-2 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              aria-label="上一年"
              className="btn btn-ghost h-7 w-7 p-0 text-sm"
              onClick={() => setYear((value) => value - 1)}
            >
              ‹
            </button>
            <span className="text-[13px] font-medium tabular-nums text-stone-800">{year}</span>
            <button
              type="button"
              aria-label="下一年"
              className="btn btn-ghost h-7 w-7 p-0 text-sm"
              onClick={() => setYear((value) => value + 1)}
            >
              ›
            </button>
          </div>

          <div className="grid grid-cols-4 gap-1">
            {Array.from({ length: 12 }, (_, index) => {
              const active = year === new Date(cursorMs).getFullYear() && index === currentMonth;
              return (
                <button
                  key={index}
                  type="button"
                  className={`rounded-lg py-1.5 text-[12px] transition ${
                    active
                      ? "bg-stone-900 font-medium text-white"
                      : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                  }`}
                  onClick={() => {
                    onPick(year, index);
                    setOpen(false);
                  }}
                >
                  {index + 1} 月
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="mt-2 w-full rounded-lg bg-stone-50 py-1.5 text-[11px] text-stone-500 hover:bg-stone-100"
            onClick={() => {
              const now = new Date();
              setYear(now.getFullYear());
              onPick(now.getFullYear(), now.getMonth());
              setOpen(false);
            }}
          >
            回到这个月
          </button>
        </div>
      ) : null}
    </div>
  );
}
