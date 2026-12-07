import { useEffect, useRef, useState } from "react";
import type { Candidate } from "../../shared/types.ts";
import { dateLabel, dayKeyOf, fmtTime, startOfDayMs } from "../../shared/datetime.ts";
import { api, type CommitResponse, type ModelOption } from "../lib/api.ts";
import { Modal } from "./Modal.tsx";

interface Props {
  onClose: () => void;
  onDone: (message: string) => void;
}

type Step = "input" | "review" | "result";

const SAMPLE = `我：帮我看看这周该做什么
AI：建议你这周三下午三点前把字节跳动的后端实习投掉，简历突出 Go 项目。
     周四 10:00 复习一下操作系统的进程调度那一章。
     周五全天整理一下这周的投递记录，顺便更新表格。`;

export function ImportModal({ onClose, onDone }: Props) {
  const [step, setStep] = useState<Step>("input");
  const [pasteText, setPasteText] = useState("");
  const [sourceRef, setSourceRef] = useState("");
  /** 拖进来或选中的文件；为空时用粘贴的文本 */
  const [files, setFiles] = useState<{ name: string; text: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  /** 每条候选来自哪个文件（files 的下标），用于分组写入 */
  const [owners, setOwners] = useState<number[]>([]);
  const [checked, setChecked] = useState<boolean[]>([]);
  const [engine, setEngine] = useState<"llm" | "rule">("rule");
  const [warning, setWarning] = useState<string | undefined>();
  const [result, setResult] = useState<CommitResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"events" | "journal">("events");
  const [journalDay, setJournalDay] = useState(() => dayKeyOf(Date.now()));
  const [modelId, setModelId] = useState("auto");
  const [options, setOptions] = useState<ModelOption[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void api
      .models()
      .then((res) => setOptions(res.options))
      .catch(() => setOptions([]));
  }, []);

  /** 真正的输入源：有文件就用文件，否则用粘贴框 */
  const sourcesOf = () => {
    if (files.length) return files;
    if (pasteText.trim()) {
      return [{ name: sourceRef.trim() || "粘贴的对话", text: pasteText }];
    }
    return [];
  };

  const parse = async () => {
    const sources = sourcesOf();
    if (sources.length === 0) {
      setError("先把对话内容粘进来，或者把文件拖进这个框里");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const all: Candidate[] = [];
      const from: number[] = [];
      let sawLlm = false;
      const warnings: string[] = [];

      // 一个文件一个文件地抽：本地模型并发会互相拖慢
      for (let index = 0; index < sources.length; index += 1) {
        const res = await api.parseTranscript(sources[index].text, modelId);
        if (res.engine === "llm") sawLlm = true;
        if (res.warning) warnings.push(`${sources[index].name}: ${res.warning}`);
        for (const candidate of res.candidates) {
          all.push(candidate);
          from.push(index);
        }
      }

      setCandidates(all);
      setOwners(from);
      setChecked(all.map(() => true));
      setEngine(sawLlm ? "llm" : "rule");
      setWarning(warnings.length ? warnings.join("；") : undefined);
      setStep("review");
      if (all.length === 0) {
        setError("没抽到带日期的事件。如果这是学习笔记（本来就没有安排），把上面切到「当作学习笔记」再点一次。");
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** 当作学习笔记：每份文件追加一段到当天日记，不生成任何事件 */
  const appendToJournal = async () => {
    const sources = sourcesOf();
    if (sources.length === 0) {
      setError("先选文件，或者把内容粘进来");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      for (const source of sources) {
        await api.appendJournal(source.text.trim(), source.name, journalDay);
      }
      onDone(`已把 ${sources.length} 份材料写进 ${journalDay} 的学习日记`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    const sources = sourcesOf();
    const pickedBySource = new Map<number, Candidate[]>();
    candidates.forEach((candidate, index) => {
      if (!checked[index]) return;
      const owner = owners[index] ?? 0;
      const list = pickedBySource.get(owner) ?? [];
      list.push(candidate);
      pickedBySource.set(owner, list);
    });

    if (pickedBySource.size === 0) {
      setError("至少选一条");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const merged: CommitResponse = { batchId: null, outcomes: [] };
      for (const [owner, items] of pickedBySource) {
        const res = await api.commitImport(items, sources[owner]?.name);
        merged.outcomes.push(...res.outcomes);
        merged.batchId = merged.batchId ?? res.batchId;
      }
      setResult(merged);
      setStep("result");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const loaded: { name: string; text: string }[] = [];
    for (const file of Array.from(list)) {
      loaded.push({ name: file.name, text: await file.text() });
    }
    // 文件名里带日期的（2026-11-14-Day6-xxx.md）自动选中那一天
    const guess = loaded.map((item) => item.name.match(/(20\d{2})[-_.年](\d{1,2})[-_.月](\d{1,2})/)).find(Boolean);
    if (guess) {
      const [, y, m, d] = guess;
      setJournalDay(`${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`);
    }
    setFiles((current) => {
      const names = new Set(current.map((item) => item.name));
      return [...current, ...loaded.filter((item) => !names.has(item.name))];
    });
    setError(null);
  };

  const counts = result
    ? result.outcomes.reduce(
        (acc, item) => {
          acc[item.kind] = (acc[item.kind] ?? 0) + 1;
          return acc;
        },
        {} as Record<string, number>,
      )
    : {};

  const pickedCount = checked.filter(Boolean).length;

  return (
    <Modal
      title="从对话导入"
      subtitle={
        step === "input"
          ? "粘贴任意 AI 的对话记录，Dayline 会把里面带时间的事挑出来"
          : step === "review"
            ? `共抽出 ${candidates.length} 条，确认后再写入日历`
            : "写入完成"
      }
      onClose={onClose}
      wide
      footer={
        step === "input" ? (
          <>
            <span className="text-[11px] text-stone-400">
              {engine === "llm"
                ? "模型解析已启用"
                : "规则解析中 · 到「设置 → AI 模型」填个 key 就能理解“下周三左右”这种说法"}
            </span>
            <div className="flex gap-2">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-dark"
                onClick={mode === "journal" ? appendToJournal : parse}
                disabled={busy}
              >
                {busy ? "处理中…" : mode === "journal" ? "写进日记" : "解析"}
              </button>
            </div>
          </>
        ) : step === "review" ? (
          <>
            <button
              type="button"
              className="btn btn-ghost px-2 text-xs"
              onClick={() => {
                setStep("input");
                setError(null);
              }}
            >
              ← 重新粘贴
            </button>
            <div className="flex gap-2">
              <span className="self-center text-[11px] text-stone-400">已选 {pickedCount} 条</span>
              <button type="button" className="btn btn-dark" onClick={commit} disabled={busy}>
                {busy ? "写入中…" : `写入 ${pickedCount} 条`}
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="text-[11px] text-stone-400">
              {(counts.conflict ?? 0) > 0
                ? "冲突的几条已经放进「待定」，去页头处理后才会落库"
                : "全部处理完毕"}
            </span>
            <button type="button" className="btn btn-dark" onClick={() => onDone("导入完成")}>
              完成
            </button>
          </>
        )
      }
    >
      {step === "input" ? (
        <div className="space-y-3">
          {/* 先问一句：这份材料是"对话记录"还是"学习笔记" */}
          <div className="flex gap-2 rounded-xl border border-stone-200 bg-stone-50 p-2">
            {(
              [
                { value: "events", label: "当作对话记录", hint: "抽成日历事件" },
                { value: "journal", label: "当作学习笔记", hint: "写进当天日记" },
              ] as const
            ).map((item) => (
              <button
                key={item.value}
                type="button"
                onClick={() => setMode(item.value)}
                className={`flex-1 rounded-lg border px-2.5 py-1.5 text-left transition ${
                  mode === item.value
                    ? "border-stone-900 bg-white shadow-sm"
                    : "border-transparent hover:bg-white/60"
                }`}
              >
                <p className="text-[12px] font-medium text-stone-800">{item.label}</p>
                <p className="text-[11px] text-stone-400">{item.hint}</p>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-outline h-8 text-xs"
              onClick={() => fileRef.current?.click()}
            >
              选择对话文件
            </button>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept=".md,.txt,.json,.log"
              className="hidden"
              onChange={(e) => {
                void addFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <input
              className="input h-8 w-56 text-xs"
              placeholder="来源，如 字节跳动.md"
              value={sourceRef}
              onChange={(e) => setSourceRef(e.target.value)}
              disabled={files.length > 0}
            />
            <button
              type="button"
              className="btn btn-ghost h-8 text-xs"
              onClick={() => {
                setPasteText(SAMPLE);
                setFiles([]);
              }}
            >
              填入示例
            </button>
          </div>

          {files.length > 0 ? (
            <ul className="space-y-1 rounded-xl border border-stone-200 p-2">
              {files.map((file, index) => (
                <li key={file.name} className="flex items-center gap-2 text-[12px] text-stone-600">
                  <span className="truncate">{file.name}</span>
                  <span className="ml-auto shrink-0 text-[10px] text-stone-400">
                    {Math.max(1, Math.round(file.text.length / 1000))}k 字
                  </span>
                  <button
                    type="button"
                    className="shrink-0 rounded px-1 text-[11px] text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                    onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}
                  >
                    移除
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {mode === "journal" ? (
            <div className="flex items-center gap-2">
              <label className="shrink-0 text-[11px] text-stone-400" htmlFor="journal-day">
                写进哪一天
              </label>
              <input
                id="journal-day"
                type="date"
                className="input h-8 w-40 text-xs tabular-nums"
                value={journalDay}
                onChange={(event) => setJournalDay(event.target.value)}
              />
              <span className="text-[11px] text-stone-400">文件名里带日期时会自动选那天</span>
            </div>
          ) : null}

          {options.length > 1 ? (
            <div className="flex items-center gap-2">
              <label className="shrink-0 text-[11px] text-stone-400" htmlFor="parse-model">
                用谁来抽
              </label>
              <select
                id="parse-model"
                className="input h-8 flex-1 text-xs"
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
              >
                {options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void addFiles(event.dataTransfer.files);
            }}
            className={`rounded-xl transition ${dragging ? "ring-2 ring-stone-900/30" : ""}`}
          >
            <textarea
              autoFocus={files.length === 0}
              className="input min-h-[240px] w-full resize-none font-mono text-[12px] leading-6"
              placeholder={
                files.length
                  ? `已选 ${files.length} 个文件，点「解析」开始抽。也可以继续把文件拖到这块区域。`
                  : "把和 AI 的对话粘进来，或者把 .md / .txt / .json 文件直接拖到这块区域\n\n支持：3月5日 15:00、下周三 下午三点、2026-12-09 10:00\n也认「周五全天」这种没有具体时刻的写法"
              }
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              disabled={files.length > 0}
            />
          </div>

          {warning ? (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">{warning}</p>
          ) : null}
          {error ? (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">{error}</p>
          ) : null}
        </div>
      ) : null}

      {step === "review" ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-500">
              <input
                type="checkbox"
                className="h-3.5 w-3.5 rounded border-stone-300"
                checked={pickedCount === candidates.length && candidates.length > 0}
                onChange={(e) => setChecked(candidates.map(() => e.target.checked))}
              />
              全选
            </label>
            <span className="text-[11px] text-stone-400">
              {engine === "rule" ? "规则解析：只认显式日期" : "模型解析"}
            </span>
          </div>

          <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200">
            {candidates.map((candidate, index) => (
              <li key={`${candidate.title}-${candidate.startMs}-${index}`} className="flex gap-3 px-3 py-2.5">
                <input
                  type="checkbox"
                  className="mt-1 h-3.5 w-3.5 shrink-0 rounded border-stone-300"
                  checked={checked[index] ?? false}
                  onChange={(e) => {
                    const next = [...checked];
                    next[index] = e.target.checked;
                    setChecked(next);
                  }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="truncate text-[13px] font-medium text-stone-800">
                      {candidate.title}
                    </span>
                    <span className="shrink-0 rounded-md bg-stone-100 px-1.5 py-0.5 text-[10px] tabular-nums text-stone-500">
                      {candidate.allDay
                        ? `${dayKeyOf(candidate.startMs)} 全天`
                        : `${dateLabel(candidate.startMs)} ${fmtTime(candidate.startMs)}`}
                    </span>
                    {candidate.startMs < startOfDayMs(Date.now()) ? (
                      <span className="shrink-0 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-600">
                        过去
                      </span>
                    ) : null}
                  </div>
                  {candidate.evidence ? (
                    <p className="mt-1 line-clamp-1 text-[11px] text-stone-400">{candidate.evidence}</p>
                  ) : null}
                  {files.length > 1 ? (
                    <p className="mt-0.5 text-[10px] text-stone-400">来自 {files[owners[index] ?? 0]?.name}</p>
                  ) : null}
                </div>
                <span className="mt-1 shrink-0 text-[10px] tabular-nums text-stone-300">
                  {Math.round(candidate.confidence * 100)}%
                </span>
              </li>
            ))}
          </ul>

          {error ? (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">{error}</p>
          ) : null}
        </div>
      ) : null}

      {step === "result" ? (
        <div className="space-y-3">
          <div className="grid grid-cols-5 gap-2">
            {[
              { key: "created", label: "新建", tone: "text-emerald-600" },
              { key: "merged", label: "并入当天", tone: "text-stone-700" },
              { key: "duplicate", label: "已存在", tone: "text-stone-400" },
              { key: "similar", label: "很像", tone: "text-amber-600" },
              { key: "conflict", label: "撞时间", tone: "text-amber-600" },
            ].map((item) => (
              <div key={item.key} className="rounded-xl bg-stone-50 px-2 py-2 text-center">
                <div className={`text-lg font-semibold tabular-nums ${item.tone}`}>
                  {counts[item.key] ?? 0}
                </div>
                <div className="text-[11px] text-stone-400">{item.label}</div>
              </div>
            ))}
          </div>

          {(counts.conflict ?? 0) + (counts.similar ?? 0) > 0 ? (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
              {(counts.conflict ?? 0) > 0 ? `有 ${counts.conflict} 条和已有安排撞了时间` : ""}
              {(counts.conflict ?? 0) > 0 && (counts.similar ?? 0) > 0 ? "，" : ""}
              {(counts.similar ?? 0) > 0 ? `有 ${counts.similar} 条这天已有很像的事` : ""}
              ，都放进了待定区。关掉窗口后点页头的「待定」处理。
            </p>
          ) : null}

          <ul className="max-h-64 space-y-1 overflow-y-auto">
            {result?.outcomes.map((outcome, index) => (
              <li
                key={`${outcome.candidate.title}-${index}`}
                className="flex items-center gap-2 rounded-lg px-2 py-1 text-[12px]"
              >
                <span className="text-stone-400">
                  {outcome.kind === "conflict" || outcome.kind === "similar"
                    ? "⚠"
                    : outcome.kind === "duplicate"
                      ? "="
                      : "✓"}
                </span>
                <span className="truncate text-stone-700">{outcome.candidate.title}</span>
                <span className="ml-auto shrink-0 text-[10px] text-stone-400">
                  {outcome.kind === "created"
                    ? "已加"
                    : outcome.kind === "merged"
                      ? "并入"
                      : outcome.kind === "duplicate"
                        ? "跳过"
                        : outcome.kind === "similar"
                          ? "很像"
                          : "撞时间"}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-stone-400">
            整批写入都可以在「撤销」里回滚（同一 batchId）。
          </p>
        </div>
      ) : null}
    </Modal>
  );
}
