import { useState } from "react";
import type { ConflictChoice, PendingItem } from "../../shared/types.ts";
import { dateLabel, fmtTime } from "../../shared/datetime.ts";

interface Props {
  pending: PendingItem[];
  onResolve: (id: string, choice: ConflictChoice) => Promise<void>;
  onEdit: (item: PendingItem) => void;
}

/**
 * 右侧栏底部的待定区。
 * 之前只有页头一个小徽标，很多人根本找不到，所以放到每天任务下面。
 */
export function PendingPanel({ pending, onResolve, onEdit }: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);

  if (pending.length === 0) return null;

  const handle = async (id: string, choice: ConflictChoice) => {
    setBusyId(id);
    try {
      await onResolve(id, choice);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="mt-5 rounded-2xl border border-amber-200 bg-stone-50 p-3 shadow-sm">
      <div className="flex items-center gap-2">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        <p className="text-[12px] font-medium text-stone-800">待定 {pending.length}</p>
        <span className="text-[11px] text-stone-400">撞了时间，还没写进日历</span>
      </div>

      <ul className="mt-2.5 space-y-2">
        {pending.map((item) => (
          <li key={item.id} className="rounded-xl border border-amber-200 bg-amber-50/50 p-2.5">
            <div className="flex items-baseline gap-1.5">
              <span className="rounded bg-amber-100 px-1 py-0.5 text-[10px] font-medium text-amber-700">
                {item.reason === "similar" ? "很像" : "冲突"}
              </span>
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-stone-800">
                {item.incoming.title}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] tabular-nums text-stone-500">
              {item.incoming.allDay
                ? `${dateLabel(item.incoming.startMs)} 全天`
                : `${dateLabel(item.incoming.startMs)} ${fmtTime(item.incoming.startMs)}`}
            </p>
            <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-stone-400">
              撞上：
              {item.conflicts
                .slice(0, 2)
                .map((conflict) => conflict.title)
                .join("、")}
              {item.conflicts.length > 2 ? ` 等 ${item.conflicts.length} 条` : ""}
            </p>

            <div className="mt-2 flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={busyId === item.id}
                className="btn btn-dark h-6 px-2 text-[11px]"
                onClick={() => onEdit(item)}
              >
                改时间再加
              </button>
              <button
                type="button"
                disabled={busyId === item.id}
                className="btn btn-outline h-6 px-2 text-[11px]"
                onClick={() => void handle(item.id, "keep_both")}
              >
                {item.reason === "similar" ? "两件事，都留" : "两个都留"}
              </button>
              <button
                type="button"
                disabled={busyId === item.id}
                className="btn btn-ghost h-6 px-2 text-[11px] text-stone-400"
                onClick={() => void handle(item.id, "discard")}
              >
                不要
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
