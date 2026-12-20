import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DAY_MS, addMonths, dateLabel, dayKeyOf, monthLabel, monthMatrix, startOfDayMs } from "../shared/datetime.ts";
import type { ConflictChoice, DaylineEvent, EventDraft, PendingItem } from "../shared/types.ts";
import type { RepeatRule } from "../shared/recurrence.ts";
import { api, setPin } from "./lib/api.ts";
import { askNotifyPermission, claim, notifyPermission, showNotification } from "./lib/notify.ts";
import { getSoundOn, playChime, unlockChime } from "./lib/chime.ts";
import { MonthGrid } from "./components/MonthGrid.tsx";
import { DayPanel } from "./components/DayPanel.tsx";
import { EventModal } from "./components/EventModal.tsx";
import { ImportModal } from "./components/ImportModal.tsx";
import { PendingModal } from "./components/PendingModal.tsx";
import { PendingPanel } from "./components/PendingPanel.tsx";
import { McpModal } from "./components/McpModal.tsx";
import { SettingsModal } from "./components/SettingsModal.tsx";
import { NoteModal } from "./components/NoteModal.tsx";
import { StatsModal } from "./components/StatsModal.tsx";
import { QuickAdd } from "./components/QuickAdd.tsx";
import { countdown } from "../shared/countdown.ts";
import { SearchBox } from "./components/SearchBox.tsx";
import { MonthPicker } from "./components/MonthPicker.tsx";

type ModalState =
  | { kind: "event"; event?: DaylineEvent; dayMs?: number; startMs?: number; draft?: { title: string; startMs: number; endMs: number; allDay: boolean; notes: string; tags: string[] }; discardPending?: string }
  | { kind: "import" }
  | { kind: "pending" }
  | { kind: "mcp" }
  | { kind: "settings" }
  | { kind: "stats" }
  | { kind: "note"; event: DaylineEvent }
  | null;

interface Toast {
  id: number;
  text: string;
  tone: "ok" | "warn";
}

export default function App() {
  const [cursor, setCursor] = useState(() => startOfDayMs(Date.now()));
  const [selectedDay, setSelectedDay] = useState(() => startOfDayMs(Date.now()));
  const [events, setEvents] = useState<DaylineEvent[]>([]);
  const [overdue, setOverdue] = useState<DaylineEvent[]>([]);
  const [pending, setPending] = useState<PendingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [pinNeeded, setPinNeeded] = useState(false);
  const [pinDraft, setPinDraft] = useState("");
  const [notifyState, setNotifyState] = useState<NotificationPermission | "unsupported">(() =>
    notifyPermission(),
  );
  const [reminders, setReminders] = useState<{ id: string; title: string; line: string; notes?: string; time?: string }[]>([]);
  const soundOn = useRef(getSoundOn());
  const currentDiscardPending = useRef<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  // 手机上打开时服务端会 401，这里接住并弹访问码
  useEffect(() => {
    const onRequired = () => setPinNeeded(true);
    window.addEventListener("dayline:pin-required", onRequired);
    return () => window.removeEventListener("dayline:pin-required", onRequired);
  }, []);

  // 电脑端提醒：轮询到点的提醒。两条腿走路——
  // 浏览器通知（能弹最好看）+ 页面内横幅（不依赖任何系统设置，一定看得见）
  useEffect(() => {
    // 设置里点「发一条测试」时，也让这张黑卡片露个脸。
    // detail 里可以带标题，方便截图/演示时造几条像样的提醒
    const onTest = (event: Event) => {
      const custom = (event as CustomEvent<{ title?: string; line?: string }>).detail;
      const now = new Date();
      const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      setReminders((current) => [
        ...current,
        {
          id: `test-${Date.now()}-${current.length}`,
          title: custom?.title ?? "测试提醒（网页内黑卡片）",
          line: custom?.line ?? `${clock} 开始`,
        },
      ]);
      if (soundOn.current) playChime();
    };
    window.addEventListener("dayline:test-reminder", onTest);

    // 浏览器要求先有用户手势才允许出声，这里顺手解锁
    const unlock = () => unlockChime();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });

    const tick = () => {
      void api
        .notifyPending()
        .then(({ items }) => {
          for (const item of items) {
            if (!claim(item.id)) continue;

            const when = new Date(item.startMs).toTimeString().slice(0, 5);
            const line = item.remindBeforeMin === 0
              ? `${when} 准点开始`
              : `${when} 开始${item.remindBeforeMin ? `（提前 ${item.remindBeforeMin} 分钟）` : ""}`;
            showNotification(item.id, `Dayline · ${item.title}`, line);
            if (soundOn.current) playChime();
            const time = item.endMs ? `${when} – ${new Date(item.endMs).toTimeString().slice(0, 5)} · ${Math.round((item.endMs - item.startMs) / 60000)} 分钟` : undefined;
            setReminders((current) => [...current, { id: item.id, title: item.title, line, time, notes: item.notes }]);
          }
        })
        .catch(() => {
          /* 网络抖动不管 */
        });
    };
    tick();
    const timer = window.setInterval(tick, 30_000);
    window.addEventListener("focus", tick);
    window.addEventListener("dayline:check-due", tick);
    return () => {
      window.removeEventListener("focus", tick);
      window.removeEventListener("dayline:check-due", tick);
      window.clearInterval(timer);
      window.removeEventListener("dayline:test-reminder", onTest);
    };
  }, []);

  const grid = useMemo(() => monthMatrix(cursor), [cursor]);
  const from = grid[0];
  const to = grid[grid.length - 1] + DAY_MS;

  const notify = useCallback((text: string, tone: Toast["tone"] = "ok") => {
    setToast({ id: Date.now(), text, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 10000);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [eventsRes, summaryRes, pendingRes] = await Promise.all([
        api.events(from, to),
        api.summary(),
        api.pending(),
      ]);
      setEvents(eventsRes.events);
      setOverdue(summaryRes.overdue);
      setPending(pendingRes.pending);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // AI 是在别的进程里写日历的（CLI / MCP），页面得自己追上来
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = window.setInterval(tick, 20_000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [refresh]);

  const dayEvents = useMemo(
    () => events.filter((event) => event.dayKey === dayKeyOf(selectedDay)),
    [events, selectedDay],
  );

  const goToday = () => {
    const today = startOfDayMs(Date.now());
    setCursor(today);
    setSelectedDay(today);
  };

  const selectDay = (dayMs: number) => {
    setSelectedDay(dayMs);
    if (new Date(dayMs).getMonth() !== new Date(cursor).getMonth()) {
      setCursor(dayMs);
    }
  };

  const submitEvent = async (draft: EventDraft, repeat: RepeatRule | null, id?: string) => {
    if (id) {
      await api.update(id, draft);
      notify("已保存");
    } else {
      const res = await api.create(draft, repeat ?? undefined);
      if (res.seriesId) {
        notify(`已按重复规则写入 ${res.seriesCreated} 次`);
      } else if (res.kind === "conflict" && !res.pendingId) {
        // 重复日程被整条拦下：有某几次会撞上已有安排
        notify(
          `有 ${res.conflictStarts?.length ?? 0} 次会撞上已有安排（${(res.conflictStarts ?? [])
            .slice(0, 3)
            .map((ms) => new Date(ms).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" }))
            .join("、")}${(res.conflictStarts?.length ?? 0) > 3 ? "…" : ""}），整条没写入`,
          "warn",
        );
      } else if (res.kind === "conflict") {
        notify(`「${draft.title}」和已有安排撞了，已放进待定`, "warn");
      } else if (res.kind === "similar") {
        notify("这天已经有很像的事，已放进待定让你确认", "warn");
      } else if (res.kind === "duplicate") {
        notify("这条已经存在，跳过了", "warn");
      } else {
        notify(res.kind === "merged" ? "已并入当天" : "已加入日历");
      }
    }
    if (currentDiscardPending.current) {
      await api.resolve(currentDiscardPending.current, "discard").catch(() => {});
      currentDiscardPending.current = null;
    }
    setModal(null);
    await refresh();
  };

  /** 一句话加事件：解析结果直接写成事件，撞时间照样进待定 */
  const quickAdd = async (input: string) => {
    const timer = countdown(input);
    if (timer) {
      const result = await api.create({
        title: timer.title, startMs: Date.now() + timer.delay, allDay: false, notes: input, source: "quick",
      });
      if (result.event) {
        const event = result.event;
        selectDay(startOfDayMs(event.startMs));
        setEvents(items => [...items.filter(e => e.id !== event.id), event].sort((a,b) => a.startMs - b.startMs));
        const reminderText = event.remindBeforeMin === 0
          ? "准点提醒"
          : event.remindBeforeMin === null
            ? "不提醒"
            : `提前 ${event.remindBeforeMin} 分钟提醒`;
        notify(`已保存「${event.title}」 · ${new Date(event.startMs).toTimeString().slice(0, 5)} 开始，${reminderText}`);
        if (timer.delay <= 3600000) {
          window.setTimeout(() => window.dispatchEvent(new Event("dayline:check-due")),
            Math.max(0, event.startMs - Date.now()) + 150);
        }
      } else {
        notify(result.kind === "duplicate" ? "已有相同日程，未重复添加" : "未写入，请查看待定事项", "warn");
      }
      void refresh();
      return;
    }
    const { kinds, reminder } = await api.quick(input);
    const created = kinds.filter(k => k === "created" || k === "merged").length;
    const pending = kinds.filter(k => k === "conflict" || k === "similar").length;
    if (created > 0 && pending === 0) notify(reminder ? `已设置 ${reminder} 提醒` : `已记上 ${created} 条`);
    else if (created > 0) notify(`记上 ${created} 条，${pending} 条撞了时间已进待定`, "warn");
    else if (pending > 0) notify("都有冲突，先去「待定」里处理", "warn");
    else notify("这些已经记过了", "warn");
    await refresh();
  };

  /** 拖动改时间：直接改，冲突交给用户自己看（是他自己拖的，不弹待定） */
  const moveEvent = async (event: DaylineEvent, startMs: number, endMs: number) => {
    await api.update(event.id, { startMs, endMs });
    notify(`「${event.title}」挪到 ${new Date(startMs).toTimeString().slice(0, 5)}`, "ok");
    await refresh();
  };
  const stopSeries = async (seriesId: string) => {
    const res = await api.stopSeries(seriesId);
    setModal(null);
    notify(`已停止重复，删掉未来 ${res.removed} 次`);
    await refresh();
  };

  const deleteEvent = async (id: string) => {
    await api.remove(id);
    setModal(null);
    notify("已删除");
    await refresh();
  };

  const toggleEvent = async (event: DaylineEvent) => {
    await api.update(event.id, { status: event.status === "done" ? "planned" : "done" });
    await refresh();
  };

  const resolve = async (id: string, choice: ConflictChoice) => {
    await api.resolve(id, choice);
    notify(choice === "discard" ? "已丢弃" : "已处理");
    await refresh();
  };

  const isEmpty = !loading && events.length === 0;

  if (pinNeeded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-50 px-6">
        <div className="w-full max-w-xs">
          <div className="mb-5 flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-stone-900 text-[13px] font-bold text-white">
              D
            </div>
            <div>
              <div className="text-[14px] font-semibold tracking-tight">Dayline</div>
              <div className="text-[10px] text-stone-400">需要访问码</div>
            </div>
          </div>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!pinDraft.trim()) return;
              setPin(pinDraft.trim());
              window.location.reload();
            }}
          >
            <input
              autoFocus
              inputMode="numeric"
              className="input text-center text-[18px] tracking-[0.4em] tabular-nums"
              placeholder="000000"
              maxLength={6}
              value={pinDraft}
              onChange={(event) => setPinDraft(event.target.value.replace(/\D/g, ""))}
            />
            <button type="submit" className="btn btn-dark w-full">
              进入
            </button>
          </form>
          <p className="mt-3 text-[11px] leading-5 text-stone-400">
            访问码在电脑端：启动 Dayline 的窗口里，或者「设置 → 手机访问」。
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      {/* 到点提醒：页面内横幅，不依赖 Windows 的通知开关 */}
      {reminders.length > 0 ? (
        <div role="status" className="fixed bottom-4 right-4 z-50 flex max-h-[70vh] w-[min(500px,calc(100vw-2rem))] flex-col gap-3 overflow-y-auto rounded-2xl shadow-2xl">
          {reminders.map((item) => (
            <div
              key={item.id}
              className="rounded-2xl border border-stone-700 bg-stone-900 p-5 text-white sm:p-6"
            >
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-amber-300">
                    <span className="h-2 w-2 rounded-full bg-amber-400" />
                    Dayline · 到点提醒
                  </p>
                  <p className="mt-3 break-words text-2xl font-semibold leading-snug sm:text-3xl">{item.title}</p>
                  <p className="mt-2 text-lg tabular-nums text-stone-200">{item.time ?? item.line}</p>
                  {item.time && <p className="mt-1 text-sm text-amber-200">{item.line}</p>}
                  {item.notes && <p className="mt-3 line-clamp-3 break-words border-t border-stone-700 pt-3 text-sm leading-6 text-stone-300">{item.notes}</p>}
                </div>
                <button
                  type="button"
                  aria-label="关掉"
                  className="shrink-0 rounded-md px-1.5 py-0.5 text-xl leading-none text-stone-400 transition hover:bg-stone-800 hover:text-white"
                  onClick={() => setReminders((current) => current.filter((r) => r.id !== item.id))}
                >
                  ✕
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <header className="sticky top-0 z-20 border-b border-stone-200 bg-stone-50/85 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] items-center gap-3 px-5 py-2.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-stone-900 text-[13px] font-bold text-white">
              D
            </div>
            <div>
              <div className="text-[14px] font-semibold leading-tight tracking-tight">Dayline</div>
              <div className="text-[10px] leading-tight text-stone-400">把对话变成日程</div>
            </div>
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            {pending.length > 0 ? (
              <button
                type="button"
                onClick={() => setModal({ kind: "pending" })}
                className="chip shrink-0 whitespace-nowrap border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                待定 {pending.length}
              </button>
            ) : null}
            {notifyState === "default" ? (
              <button
                type="button"
                className="chip hidden shrink-0 whitespace-nowrap border border-stone-300 bg-white text-stone-600 hover:border-stone-900 hover:text-stone-900 sm:inline-flex"
                onClick={async () => {
                  const ok = await askNotifyPermission();
                  setNotifyState(ok ? "granted" : notifyPermission());
                  notify(ok ? "桌面提醒已开启" : "浏览器拒绝了通知权限", ok ? "ok" : "warn");
                }}
              >
                开启桌面提醒
              </button>
            ) : null}
            <SearchBox
              onPick={(event) => {
                setCursor(event.startMs);
                setSelectedDay(startOfDayMs(event.startMs));
                setModal({ kind: "event", event });
              }}
            />
            <button type="button" className="btn btn-ghost shrink-0 whitespace-nowrap text-[13px]" onClick={() => setModal({ kind: "mcp" })}>
              接入 AI
            </button>
            <button
              type="button"
              className="btn btn-ghost shrink-0 whitespace-nowrap text-[13px]"
              onClick={() => setModal({ kind: "stats" })}
            >
              统计
            </button>
            <button
              type="button"
              className="btn btn-ghost shrink-0 whitespace-nowrap text-[13px]"
              onClick={() => setModal({ kind: "settings" })}
            >
              设置
            </button>
            <button type="button" className="btn btn-dark text-[13px]" onClick={() => setModal({ kind: "import" })}>
              导入对话
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1560px] px-5 py-5">
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <MonthPicker
              cursorMs={cursor}
              label={monthLabel(cursor)}
              onPick={(year, month) => {
                const next = new Date(year, month, 1).getTime();
                setCursor(next);
                setSelectedDay(startOfDayMs(year === new Date().getFullYear() && month === new Date().getMonth() ? Date.now() : next));
              }}
            />
            <p className="mt-0.5 text-[11px] text-stone-400">
              {dateLabel(Date.now())} · 本月 {events.length} 个事件
              {overdue.length > 0 ? ` · ${overdue.length} 个逾期` : ""}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="上个月"
              className="btn btn-outline h-8 w-8 p-0 text-base leading-none"
              onClick={() => setCursor(addMonths(cursor, -1))}
            >
              ‹
            </button>
            <button type="button" className="btn btn-outline h-8 px-3 text-xs" onClick={goToday}>
              今天
            </button>
            <button
              type="button"
              aria-label="下个月"
              className="btn btn-outline h-8 w-8 p-0 text-base leading-none"
              onClick={() => setCursor(addMonths(cursor, 1))}
            >
              ›
            </button>
          </div>
        </div>

        {error ? (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
            接口出错：{error}
          </div>
        ) : null}

        {isEmpty ? (
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-stone-300 bg-white px-4 py-3">
            <p className="text-[13px] text-stone-600">
              日历还是空的。把和 AI 的对话粘进来，它会把「周三投简历」这类事挑出来。
            </p>
            <button
              type="button"
              className="btn btn-dark h-8 text-xs"
              onClick={() => setModal({ kind: "import" })}
            >
              导入对话
            </button>
          </div>
        ) : null}

        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <div className="order-2 min-w-0 flex-1 pr-8 lg:order-1">
            <QuickAdd onSubmit={quickAdd} onEmpty={(text) => notify(text, "warn")} />
            <MonthGrid
              cursorMs={cursor}
              selectedDayMs={selectedDay}
              events={events}
              onSelectDay={selectDay}
              onAddEvent={(dayMs) => setModal({ kind: "event", dayMs })}
              onAddAt={(dayMs, hour) => setModal({ kind: "event", startMs: dayMs + hour * 3_600_000 })}
              onMoveEvent={moveEvent}
              onShiftMonth={(delta) => setCursor(addMonths(cursor, delta))}
              onOpenEvent={(event) => event.source === "study-plan" && event.notePath
                ? setModal({ kind: "note", event }) : setModal({ kind: "event", event })}
            />
            <p className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-stone-400">
              <span className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
                求职
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                学习
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-stone-300" />
                生活
              </span>
              <span className="ml-auto">同一时间已有安排时，Dayline 会先问你，不直接覆盖</span>
            </p>
          </div>

          <div className="order-1 w-full lg:order-2 lg:w-[336px] lg:shrink-0">
            <DayPanel
              dayMs={selectedDay}
              events={dayEvents}
              overdue={overdue}
              onAdd={() => setModal({ kind: "event", dayMs: selectedDay })}
              onOpen={(event) => setModal({ kind: "event", event })}
              onToggle={(event) => void toggleEvent(event)}
              onOpenNote={(event) => setModal({ kind: "note", event })}
            />
            <PendingPanel
              pending={pending}
              onResolve={resolve}
              onEdit={(item) => {
                currentDiscardPending.current = item.id;
                setModal({
                  kind: "event",
                  draft: {
                    title: item.incoming.title,
                    startMs: item.incoming.startMs,
                    endMs: item.incoming.endMs ?? item.incoming.startMs + 3_600_000,
                    allDay: Boolean(item.incoming.allDay),
                    notes: item.incoming.notes ?? "",
                    tags: item.incoming.tags ?? [],
                  },
                });
              }}
            />
          </div>
        </div>
      </main>

      {modal?.kind === "event" ? (
        <EventModal
          event={modal.event}
          dayMs={modal.dayMs}
          startMs={modal.startMs}
          draft={modal.draft}
          onClose={() => setModal(null)}
          onSubmit={submitEvent}
          onDelete={deleteEvent}
          onOpenNote={(event) => setModal({ kind: "note", event })}
          onStopSeries={(seriesId) => void stopSeries(seriesId)}
        />
      ) : null}

      {modal?.kind === "note" ? (
        <NoteModal
          event={modal.event}
          onClose={() => setModal(null)}
          onChanged={(message) => {
            notify(message);
            void refresh();
          }}
        />
      ) : null}

      {modal?.kind === "import" ? (
        <ImportModal
          onClose={() => setModal(null)}
          onDone={(message) => {
            setModal(null);
            notify(message);
            void refresh();
          }}
        />
      ) : null}

      {modal?.kind === "pending" ? (
        <PendingModal
          pending={pending}
          onClose={() => setModal(null)}
          onResolve={resolve}
          onEdit={(item) => {
            currentDiscardPending.current = item.id;
            setModal({
              kind: "event",
              draft: {
                title: item.incoming.title,
                startMs: item.incoming.startMs,
                endMs: item.incoming.endMs ?? item.incoming.startMs + 3_600_000,
                allDay: Boolean(item.incoming.allDay),
                notes: item.incoming.notes ?? '',
                tags: item.incoming.tags ?? [],
              },
            });
          }}
        />
      ) : null}

      {modal?.kind === "mcp" ? <McpModal onClose={() => setModal(null)} /> : null}

      {modal?.kind === "settings" ? (
        <SettingsModal
          onClose={() => setModal(null)}
          onSaved={(message) => {
            setModal(null);
            notify(message);
          }}
        />
      ) : null}

      {modal?.kind === "stats" ? <StatsModal onClose={() => setModal(null)} /> : null}

      {toast ? (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2">
          <div
            className={`animate-in rounded-xl px-3.5 py-2 text-[12px] font-medium shadow-lg ${
              toast.tone === "warn" ? "bg-amber-600 text-white" : "bg-stone-900 text-white"
            }`}
          >
            {toast.text}
          </div>
        </div>
      ) : null}
    </div>
  );
}
