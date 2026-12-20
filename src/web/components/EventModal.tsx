import { useEffect, useState } from "react";
import type { DaylineEvent, EventDraft } from "../../shared/types.ts";
import { dayKeyOf, fmtTime, localDateTime, startOfDayMs } from "../../shared/datetime.ts";
import { REMIND_MINUTES, reminderLabel } from "../../shared/reminder.ts";
import { api } from "../lib/api.ts";
import { Modal } from "./Modal.tsx";
import { CATEGORY_LABEL, categoryOf, type Category } from "../lib/palette.ts";
import { NoteIcon, RepeatIcon } from "./icons.tsx";
import type { RepeatRule } from "../../shared/recurrence.ts";

interface Props {
  event?: DaylineEvent;
  dayMs?: number;
  /** 从展开视图的某个时间点进来时，直接带上这个时刻 */
  startMs?: number;
  onClose: () => void;
  onSubmit: (draft: EventDraft, repeat: RepeatRule | null, id?: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onOpenNote?: (event: DaylineEvent) => void;
  onStopSeries?: (seriesId: string) => void;
  /** 从待定项「改个时间再加」带进来的预填内容 */
  draft?: { title: string; startMs: number; endMs: number; allDay: boolean; notes: string; tags: string[] };
}

function defaultStartMs(dayMs: number): number {
  const isToday = startOfDayMs(Date.now()) === startOfDayMs(dayMs);
  const d = new Date(dayMs);
  if (isToday) {
    const next = new Date();
    next.setHours(next.getHours() + 1, 0, 0, 0);
    return next.getTime();
  }
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

export function EventModal({
  event,
  dayMs,
  startMs,
  onClose,
  onSubmit,
  onDelete,
  onOpenNote,
  onStopSeries,
  draft,
}: Props) {
  const baseDay = event ? event.startMs : (draft?.startMs ?? startMs ?? defaultStartMs(dayMs ?? Date.now()));
  const [title, setTitle] = useState(event?.title ?? draft?.title ?? "");
  const [allDay, setAllDay] = useState(event?.allDay ?? draft?.allDay ?? false);
  const [dateVal, setDateVal] = useState(dayKeyOf(baseDay));
  const [startTime, setStartTime] = useState(fmtTime(baseDay));
  const [endTime, setEndTime] = useState(
    fmtTime(event ? event.endMs : (draft?.endMs ?? baseDay + 60 * 60 * 1000)),
  );
  const [category, setCategory] = useState<Category>(event ? categoryOf(event) : "job");
  const [notes, setNotes] = useState(event?.notes ?? draft?.notes ?? "");
  const [repeat, setRepeat] = useState<RepeatRule | "none">("none");
  // 新建有时间的事件默认提前 30 分钟，编辑事件保留已保存的设置。
  const [remind, setRemind] = useState<number | null>(event ? event.remindBeforeMin : 30);
  const [quotaLeft, setQuotaLeft] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api
      .quota()
      .then((res) => setQuotaLeft(res.reminderLeft))
      .catch(() => setQuotaLeft(null));
  }, []);

  const save = async () => {
    const trimmed = title.trim();
    if (!trimmed) {
      setError("给这件事起个名字");
      return;
    }
    const startMs = localDateTime(dateVal, allDay ? null : startTime);
    const endMs = allDay ? null : localDateTime(dateVal, endTime);
    if (!allDay && endMs !== null && endMs <= startMs) {
      setError("结束时间要晚于开始时间");
      return;
    }
    setBusy(true);
    try {
      await onSubmit(
        {
          title: trimmed,
          startMs,
          endMs,
          allDay,
          notes: notes.trim(),
          tags: [CATEGORY_LABEL[category]],
          remindBeforeMin: allDay ? null : remind,
        },
        repeat === "none" ? null : repeat,
        event?.id,
      );
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={event ? "编辑事件" : "新建事件"}
      subtitle={event ? undefined : "写好之后也可以从对话里直接导入"}
      onClose={onClose}
      footer={
        <>
          <div>
            {event && onDelete ? (
              <button
                type="button"
                className="btn btn-danger px-2 text-xs"
                onClick={async () => {
                  await onDelete(event.id);
                }}
              >
                删除
              </button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              取消
            </button>
            <button type="button" className="btn btn-dark" onClick={save} disabled={busy}>
              {busy ? "保存中…" : "保存"}
            </button>
          </div>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="label" htmlFor="event-title">
            标题
          </label>
          <input
            id="event-title"
            autoFocus
            className="input"
            placeholder="例如：投递字节跳动 · 后端实习"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) void save();
            }}
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAllDay(!allDay)}
            className={`flex h-5 w-9 items-center rounded-full p-0.5 transition ${
              allDay ? "bg-stone-900" : "bg-stone-200"
            }`}
            aria-pressed={allDay}
          >
            <span
              className={`h-4 w-4 rounded-full bg-white shadow transition ${
                allDay ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
          <span className="text-sm text-stone-600">全天</span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="label" htmlFor="event-date">
              日期
            </label>
            <input
              id="event-date"
              type="date"
              className="input"
              value={dateVal}
              onChange={(e) => setDateVal(e.target.value)}
            />
          </div>
          {!allDay ? (
            <>
              <div>
                <label className="label" htmlFor="event-start">
                  开始
                </label>
                <input
                  id="event-start"
                  type="time"
                  className="input tabular-nums"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                />
              </div>
              <div>
                <label className="label" htmlFor="event-end">
                  结束
                </label>
                <input
                  id="event-end"
                  type="time"
                  className="input tabular-nums"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                />
              </div>
            </>
          ) : null}
        </div>

        <div>
          <span className="label">分类</span>
          <div className="flex gap-1.5">
            {(Object.keys(CATEGORY_LABEL) as Category[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setCategory(key)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  category === key
                    ? "bg-stone-900 text-white"
                    : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                }`}
              >
                {CATEGORY_LABEL[key]}
              </button>
            ))}
          </div>
        </div>

        {!event ? (
          <div>
            <label className="label" htmlFor="event-repeat">
              重复
            </label>
            <select
              id="event-repeat"
              className="input"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value as RepeatRule | "none")}
            >
              <option value="none">不重复</option>
              <option value="daily">每天</option>
              <option value="weekly">每周这一天</option>
              <option value="weekdays">工作日（周一到周五）</option>
              <option value="monthly">每月这一天</option>
            </select>
            {repeat !== "none" ? (
              <p className="mt-1 text-[11px] text-stone-400">
                会先往后写 4 个月；只要里面有一次撞上已有安排，整条都不会写。
              </p>
            ) : null}
          </div>
        ) : event.seriesId && onStopSeries ? (
          <div className="flex items-center justify-between rounded-xl border border-stone-200 bg-stone-50 px-3 py-2">
            <div className="flex items-center gap-2 text-[12px] text-stone-600">
              <RepeatIcon className="h-3.5 w-3.5 text-stone-400" />
              这是一条重复日程的一次
            </div>
            <button
              type="button"
              className="btn btn-outline h-7 px-2 text-[11px]"
              onClick={() => onStopSeries(event.seriesId as string)}
            >
              停止重复
            </button>
          </div>
        ) : null}

        {!allDay ? (
          <div>
            <label className="label" htmlFor="event-remind">
              到点提醒（推到微信）
            </label>
            <select
              id="event-remind"
              className="input"
              value={remind === null ? "none" : String(remind)}
              onChange={(e) => setRemind(e.target.value === "none" ? null : Number(e.target.value))}
            >
              <option value="none">不提醒</option>
              {REMIND_MINUTES.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {reminderLabel(minutes)}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] leading-5 text-stone-400">
              Server酱 免费版每天只能推 5 条，这是它自己的限制；早报固定占 1 条，
              剩下 {quotaLeft ?? 4} 条给提醒。全天的日程不单独提醒，交给早报。
            </p>
          </div>
        ) : null}

        <div>
          <label className="label" htmlFor="event-notes">
            备注
          </label>
          <textarea
            id="event-notes"
            className="input min-h-[64px] resize-none"
            placeholder="投递链接、面试形式、复习范围…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        {event && onOpenNote ? (
          <div className="flex items-center justify-between rounded-xl border border-stone-200 bg-stone-50 px-3 py-2">
            <div className="flex items-center gap-2 text-[12px] text-stone-600">
              <NoteIcon className="h-3.5 w-3.5 text-stone-400" />
              {event.notePath ? "这次有一篇学习笔记" : "还没有学习笔记"}
            </div>
            <button
              type="button"
              className="btn btn-outline h-7 px-2 text-[11px]"
              onClick={() => onOpenNote(event)}
            >
              {event.notePath ? "打开" : "写一篇"}
            </button>
          </div>
        ) : null}

        {error ? (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">{error}</p>
        ) : null}
      </div>
    </Modal>
  );
}
