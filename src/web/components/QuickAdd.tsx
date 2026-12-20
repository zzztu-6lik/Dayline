import { useState } from "react";

import { countdown } from "../../shared/countdown.ts";

interface Props {
  onSubmit: (input: string) => Promise<void>;
  /** 一条都没抽出来时给用户一句人话 */
  onEmpty: (text: string) => void;
}

/** 分类逻辑在 shared 里，Web / API / MCP 共用同一套 */

/**
 * 一句话加事件。比打开弹窗选日期快，适合"明天下午三点投字节"这种
 * 一句话就说清楚的事；要改细节再点开那条事件。
 */
export function QuickAdd({ onSubmit, onEmpty }: Props) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      await onSubmit(value);
      setText("");
    } catch (error) {
      onEmpty(`添加失败：${(error as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-3 flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-3 py-2">
      <span className="shrink-0 text-[13px] text-stone-300">✎</span>
      <input
        className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-stone-400"
        placeholder="说一句：明天下午三点投字节跳动（多件事用 ； 分开）"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) void submit();
        }}
        disabled={busy}
      />
      <span className="hidden shrink-0 text-[11px] text-stone-500 sm:block">{countdown(text)?.label ?? "回车记上"}</span>
      {text.trim() ? (
        <button
          type="button"
          className="btn btn-dark h-7 shrink-0 px-2.5 text-[11px]"
          onClick={() => void submit()}
          disabled={busy}
        >
          {busy ? "记…" : "记上"}
        </button>
      ) : null}
    </div>
  );
}
