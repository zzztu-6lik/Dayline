import { useState } from "react";
import type { ConflictChoice, PendingItem } from "../../shared/types.ts";
import { dateLabel, fmtTime } from "../../shared/datetime.ts";
import { Modal } from "./Modal.tsx";

interface Props {
  pending: PendingItem[];
  onClose: () => void;
  onResolve: (id: string, choice: ConflictChoice) => Promise<void>;
  /** 改个时间再加：把这条待定带进事件弹窗预填 */
  onEdit: (item: PendingItem) => void;
}

export function PendingModal({ pending, onClose, onResolve, onEdit }: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const handle = async (id: string, choice: ConflictChoice) => {
    setBusyId(id);
    try {
      await onResolve(id, choice);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Modal
      title="待定事件"
      subtitle="这些和已有安排撞了时间，先不写进日历，等你定"
      onClose={onClose}
      wide
      footer={
        <>
          <span className="text-[11px] text-stone-400">AI 在对话里也会问同样的问题</span>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            关闭
          </button>
        </>
      }
    >
      {pending.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-200 py-12 text-center">
          <p className="text-sm text-stone-500">没有待定项</p>
          <p className="mt-1 text-xs text-stone-400">冲突处理完这里就空了</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {pending.map((item) => {
            const similar = item.reason === "similar";
            return (
              <li key={item.id} className="rounded-xl border border-amber-200 bg-amber-50/40 p-3">
                <div className="flex items-baseline gap-2">
                  <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                    {similar ? "很像" : "冲突"}
                  </span>
                  <span className="text-[13px] font-medium text-stone-800">{item.incoming.title}</span>
                  <span className="text-[11px] tabular-nums text-stone-500">
                    {item.incoming.allDay
                      ? `${dateLabel(item.incoming.startMs)} 全天`
                      : `${dateLabel(item.incoming.startMs)} ${fmtTime(item.incoming.startMs)}`}
                  </span>
                </div>

                <div className="mt-1.5 pl-8">
                  <p className="text-[11px] text-stone-400">
                    {similar ? "这天已有很像的事：" : "和这些冲突："}
                  </p>
                  <ul className="mt-0.5 space-y-0.5">
                    {item.conflicts.map((conflict) => (
                      <li key={conflict.id} className="text-[12px] text-stone-600">
                        ·{" "}
                        <span className="tabular-nums text-stone-400">
                          {conflict.allDay ? "全天" : fmtTime(conflict.startMs)}
                        </span>{" "}
                        {conflict.title}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-2.5 flex gap-2 pl-8">
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    className="btn btn-outline h-7 px-2.5 text-[11px]"
                    onClick={() => void handle(item.id, "keep_both")}
                  >
                    {similar ? "这是两件事，都留" : "两个都留"}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    className="btn btn-outline h-7 px-2.5 text-[11px]"
                    onClick={() => void handle(item.id, "replace")}
                  >
                    {similar ? "是同一件事，换掉旧的" : "替换原来的"}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    className="btn btn-outline h-7 px-2.5 text-[11px]"
                    onClick={() => onEdit(item)}
                  >
                    改时间再加
                  </button>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    className="btn btn-ghost h-7 px-2.5 text-[11px] text-stone-400"
                    onClick={() => void handle(item.id, "discard")}
                  >
                    不要这条
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
