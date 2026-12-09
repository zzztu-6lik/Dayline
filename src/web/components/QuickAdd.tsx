import { useState } from "react";
import type { Candidate } from "../../shared/types.ts";
import { api } from "../lib/api.ts";

interface Props {
  /** 解析出来的候选，交给外面统一处理（写库 + 提示 + 刷新） */
  onCandidates: (candidates: Candidate[]) => Promise<void>;
  /** 一条都没抽出来时给用户一句人话 */
  onEmpty: (text: string) => void;
}

/** 按标题猜个分类，省得每次都弹框让人选 */
function guessTag(title: string): string {
  if (/投递|面试|笔试|简历|招聘|HR|offer/i.test(title)) return "求职";
  if (/复习|学习|刷题|LeetCode|算法|论文|课程|笔记|作业/i.test(title)) return "学习";
  return "生活";
}

/**
 * 一句话加事件。比打开弹窗选日期快，适合"明天下午三点投字节"这种
 * 一句话就说清楚的事；要改细节再点开那条事件。
 */
export function QuickAdd({ onCandidates, onEmpty }: Props) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      // ruleFirst：一句话输入先走规则解析，毫秒级出结果；抽不出才叫模型
      const parsed = await api.parseTranscript(value, undefined, true);
      if (parsed.candidates.length === 0) {
        onEmpty("没听出时间。补一句「明天下午三点」这种说法再试");
        return;
      }
      const withTags = parsed.candidates.map((candidate) => ({
        ...candidate,
        tags: candidate.tags?.length ? candidate.tags : [guessTag(candidate.title)],
      }));
      setText("");
      await onCandidates(withTags);
    } catch (error) {
      onEmpty((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-3 flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-3 py-2">
      <span className="shrink-0 text-[13px] text-stone-300">✎</span>
      <input
        className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-stone-400"
        placeholder="说一句：明天下午三点投字节跳动"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void submit();
        }}
        disabled={busy}
      />
      <span className="hidden shrink-0 text-[11px] text-stone-300 sm:block">回车记上</span>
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
