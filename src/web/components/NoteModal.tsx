import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { DaylineEvent } from "../../shared/types.ts";
import { headingsOf, journalHeadings, sourceKey } from "../../shared/journalMarkdown.ts";
import { dateLabel, fmtTime } from "../../shared/datetime.ts";
import { api } from "../lib/api.ts";
import { Modal } from "./Modal.tsx";
import { NoteIcon } from "./icons.tsx";

interface HeadingItem {
  level: number;
  text: string;
  id: string;
}

interface HeadingGroup {
  source: HeadingItem;
  chapters: HeadingItem[];
}

export function noteOutline(markdown: string, journal: boolean): HeadingGroup[] {
  const items = journal ? journalHeadings(markdown) : headingsOf(markdown);
  const groups = new Map<string, HeadingGroup>();
  let current: HeadingGroup | undefined;
  for (const [i, h] of items.entries()) {
    if (h.level < 2 || h.level > (journal ? 4 : 3) || !h.text) continue;
    if (journal && h.level > 2 && /^\d{1,2}:\d{2}\s+学习记录$/.test(h.text)) continue;
    const heading = { level: h.level, text: h.text, id: "section-" + h.start };
    if (journal && !markdown.slice(h.end, items[i + 1]?.start).trim() &&
        (!items[i + 1] || items[i + 1].level <= h.level)) {
      if (h.level === 2) current = undefined;
      continue;
    }
    if (h.level === 2 || !current) {
      const key = journal && h.level === 2 ? sourceKey(h.text) : heading.id;
      current = groups.get(key) ?? { source: heading, chapters: [] };
      groups.set(key, current);
    } else {
      current.chapters.push(heading);
    }
  }
  return [...groups.values()];
}

export const components: Components = {
  h1: ({ children }) => (
    <h1 className="mb-4 mt-1 text-[22px] font-semibold tracking-tight text-stone-900">{children}</h1>
  ),
  h2: ({ node, children }) => (
    <h2
      id={"section-" + node?.position?.start.offset}
      className="mb-2 mt-7 scroll-mt-4 border-b border-stone-200/70 pb-1.5 text-[16px] font-semibold text-stone-900"
    >
      {children}
    </h2>
  ),
  h3: ({ node, children }) => (
    <h3
      id={"section-" + node?.position?.start.offset}
      className="mb-1.5 mt-5 scroll-mt-4 text-[14px] font-semibold text-stone-800"
    >
      {children}
    </h3>
  ),
  h4: ({ node, children }) => (
    <h4 id={"section-" + node?.position?.start.offset} className="mt-4 scroll-mt-4 text-sm font-semibold">{children}</h4>
  ),
  p: ({ children }) => <p className="my-3 text-[14px] leading-[1.85] text-stone-700">{children}</p>,
  ul: ({ children }) => (
    <ul className="my-3 list-disc space-y-1.5 pl-5 text-[14px] leading-[1.8] text-stone-700">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-3 list-decimal space-y-1.5 pl-5 text-[14px] leading-[1.8] text-stone-700">{children}</ol>
  ),
  li: ({ children }) => <li className="pl-0.5">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-stone-900">{children}</strong>,
  blockquote: ({ children }) => (
    <blockquote className="my-4 rounded-r-lg border-l-3 border-amber-300 bg-amber-50/50 py-1 pl-4 text-[13px] leading-[1.8] text-stone-600">
      {children}
    </blockquote>
  ),
  pre: ({ children }) => (
    <pre className="my-3 overflow-x-auto rounded-xl bg-stone-900 p-3 text-[12px] leading-5 text-stone-100">
      {children}
    </pre>
  ),
  code: ({ className, children }) =>
    className?.includes("language-") ? (
      <code className={className}>{children}</code>
    ) : (
      <code className="rounded bg-stone-100 px-1 py-0.5 font-mono text-[12px] text-stone-800">
        {children}
      </code>
    ),
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer" className="text-indigo-600 underline underline-offset-2">
      {children}
    </a>
  ),
  hr: () => <hr className="my-4 border-stone-200" />,
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto">
      <table className="w-full border-collapse text-[12px]">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-stone-200 bg-stone-50 px-2 py-1 text-left font-medium">{children}</th>
  ),
  td: ({ children }) => <td className="border border-stone-200 px-2 py-1">{children}</td>,
};

interface Props {
  event: DaylineEvent;
  onClose: () => void;
  onChanged: (message: string) => void;
}

/** 笔记正文的第一行常常就是事件标题，预览里去掉，免得和弹窗标题重复 */
function previewContent(content: string, title: string): string {
  const lines = content.split(/\r?\n/);
  const first = lines[0] ?? "";
  if (first.startsWith("# ") && first.slice(2).trim() === title.trim()) {
    return lines.slice(1).join("\n").replace(/^\s*\n/, "");
  }
  return content;
}

export function NoteModal({ event, onClose, onChanged }: Props) {
  const [loading, setLoading] = useState(true);
  const [exists, setExists] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [editing, setEditing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [sourcePanel, setSourcePanel] = useState(false);
  const [source, setSource] = useState(event.notes);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    void api
      .note(event.id)
      .then((res) => {
        setExists(res.exists);
        setFileName(res.fileName);
        setContent(res.content);
      })
      .catch((error: Error) => setMessage({ tone: "err", text: error.message }))
      .finally(() => setLoading(false));
  }, [event.id]);

  const save = async () => {
    setBusy(true);
    try {
      const res = await api.saveNote(event.id, content);
      setFileName(res.fileName);
      setExists(true);
      setEditing(false);
      onChanged("笔记已保存");
    } catch (error) {
      setMessage({ tone: "err", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api.deleteNote(event.id);
      onChanged("笔记已删除");
      onClose();
    } catch (error) {
      setMessage({ tone: "err", text: (error as Error).message });
      setBusy(false);
    }
  };

  const generate = async () => {
    setGenerating(true);
    setMessage(null);
    try {
      const res = await api.generateNote(event.id, source);
      setContent(res.view.content);
      setFileName(res.view.fileName);
      setExists(true);
      setEditing(false);
      setSourcePanel(false);
      setMessage(
        res.engine === "llm"
          ? { tone: "ok", text: "模型写好了，可以直接改" }
          : {
              tone: "ok",
              text: res.warning ? `模型没调通，先给了一份模板：${res.warning}` : "已生成模板，填两句就能用",
            },
      );
      onChanged("笔记已生成");
    } catch (error) {
      setMessage({ tone: "err", text: (error as Error).message });
    } finally {
      setGenerating(false);
    }
  };

  const when = event.allDay
    ? `${dateLabel(event.startMs)} 全天`
    : `${dateLabel(event.startMs)} ${fmtTime(event.startMs)}–${fmtTime(event.endMs)}`;

  /** 点目录跳到正文里对应的标题。滚的是正文容器，不是整个页面 */
  const article = useRef<HTMLElement>(null);
  const jumpTo = (id: string) => {
    const target = article.current?.querySelector("#" + id);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    setActiveHeading(id);
  };

  const [activeHeading, setActiveHeading] = useState<string | null>(null);

  const readable = previewContent(content, event.title);
  const charCount = readable.replace(/\s/g, "").length;
  const journal = event.source === "journal" || !!fileName?.startsWith("journal/");
  const headingGroups = useMemo(() => noteOutline(readable, journal), [readable, journal]);
  const [collapsedSources, setCollapsedSources] = useState<Set<string>>(new Set());
  const toggleSource = (id: string) => {
    setCollapsedSources((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <Modal
      title={journal ? "学习日记" : event.source === "study-plan" ? "学习计划" : "学习笔记"}
      subtitle={`${event.title} · ${when}`}
      onClose={onClose}
      book
      footer={
        <>
          <div className="flex items-center gap-1">
            {exists ? (
              <button
                type="button"
                className="btn btn-ghost px-2 text-xs"
                onClick={() => setEditing(!editing)}
                disabled={busy}
              >
                {editing ? "预览" : "编辑"}
              </button>
            ) : null}
            {exists ? (
              <button
                type="button"
                className="btn btn-danger px-2 text-xs"
                onClick={remove}
                disabled={busy}
              >
                删除
              </button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {fileName ? (
              <span className="hidden text-[11px] text-stone-400 sm:block">{journal ? fileName : "notes/" + fileName}</span>
            ) : null}
            {editing ? (
              <button type="button" className="btn btn-dark" onClick={save} disabled={busy}>
                {busy ? "保存中…" : "保存"}
              </button>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                关闭
              </button>
            )}
          </div>
        </>
      }
    >
      {loading ? (
        <p className="py-10 text-center text-sm text-stone-400">载入中…</p>
      ) : sourcePanel ? (
        <div className="space-y-3">
          <p className="text-[12px] leading-5 text-stone-500">
            把今天学的内容粘进来——和 AI 的对话、讲义、报错信息都行。Dayline 会整理成可复习的笔记。
          </p>
          <textarea
            autoFocus
            className="input min-h-[240px] resize-none font-mono text-[12px] leading-6"
            placeholder="比如：今天看了进程调度，时间片轮转和优先级调度…"
            value={source}
            onChange={(e) => setSource(e.target.value)}
          />
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-dark" onClick={generate} disabled={generating}>
              {generating ? "生成中…" : "生成笔记"}
            </button>
            <button
              type="button"
              className="btn btn-ghost text-xs"
              onClick={() => setSourcePanel(false)}
              disabled={generating}
            >
              取消
            </button>
            <span className="text-[11px] text-stone-400">没配模型时会生成一份可填的模板</span>
          </div>
        </div>
      ) : editing ? (
        <textarea
          autoFocus
          className="input min-h-[320px] resize-none font-mono text-[12px] leading-6"
          value={content}
          onChange={(e) => setContent(e.target.value)}
        />
      ) : exists ? (
        <div className="flex h-full min-h-0 flex-col md:flex-row">
          {headingGroups.length > 0 && (
            <select aria-label="章节目录" className="w-full shrink-0 border-b border-stone-200 p-2 md:hidden"
              value={activeHeading ?? ""} onChange={e => jumpTo(e.target.value)}>
              <option value="" disabled>章节目录</option>
              {headingGroups.flatMap((group) => [
                <option key={group.source.id} value={group.source.id}>{group.source.text}</option>,
                ...group.chapters.map((chapter) => (
                  <option key={chapter.id} value={chapter.id}>　{chapter.text}</option>
                )),
              ])}
            </select>
          )}
          {/* 左：书脊。放日期、文件、字数、目录，不抢正文的注意力 */}
          <aside className="hidden w-56 shrink-0 overflow-y-auto border-r border-stone-200/80 bg-stone-50/70 px-4 py-5 md:block">
            <p className="text-[11px] uppercase tracking-wider text-stone-400">学习笔记</p>
            <p className="mt-1.5 text-[13px] font-medium leading-5 text-stone-800">{event.title}</p>
            <p className="mt-1 text-[11px] tabular-nums text-stone-400">{when}</p>

            <dl className="mt-4 space-y-2 text-[11px]">
              <div>
                <dt className="text-stone-400">字数</dt>
                <dd className="tabular-nums text-stone-600">{charCount} 字</dd>
              </div>
              <div>
                <dt className="text-stone-400">文件</dt>
                <dd className="break-all font-mono text-stone-500">{fileName}</dd>
              </div>
            </dl>

            {headingGroups.length > 0 ? (
              <nav className="mt-5 border-t border-stone-200/80 pt-3">
                <p className="mb-1.5 text-[11px] uppercase tracking-wider text-stone-400">目录</p>
                <ul className="space-y-1">
                  {headingGroups.map((group) => {
                    const collapsed = collapsedSources.has(group.source.id);
                    return (
                      <li key={group.source.id}>
                        <div className="flex items-center gap-1">
                          {group.chapters.length > 0 ? (
                            <button
                              type="button"
                              aria-label={collapsed ? `展开 ${group.source.text}` : `收起 ${group.source.text}`}
                              aria-expanded={!collapsed}
                              onClick={() => toggleSource(group.source.id)}
                              className="h-5 w-5 shrink-0 rounded text-stone-400 hover:bg-white hover:text-stone-700"
                            >
                              {collapsed ? "›" : "⌄"}
                            </button>
                          ) : (
                            <span className="h-5 w-5 shrink-0" aria-hidden="true" />
                          )}
                          <button
                            type="button"
                            title={group.source.text}
                            onClick={() => jumpTo(group.source.id)}
                            className={`min-w-0 flex-1 truncate rounded px-1 py-1 text-left text-[11px] leading-5 transition ${activeHeading === group.source.id ? "bg-white font-medium text-stone-900 shadow-sm" : "text-stone-700 hover:bg-white hover:text-stone-900"}`}
                          >
                            {group.source.text}
                          </button>
                        </div>
                        {!collapsed && group.chapters.length > 0 ? (
                          <ul className="ml-6 mt-0.5 space-y-0.5 border-l border-stone-200 pl-2">
                            {group.chapters.map((chapter) => (
                              <li key={chapter.id} className={chapter.level === 4 ? "pl-3" : undefined}>
                                <button
                                  type="button"
                                  title={chapter.text}
                                  onClick={() => jumpTo(chapter.id)}
                                  className={`block w-full truncate rounded px-1.5 py-1 text-left text-[11px] leading-5 transition ${activeHeading === chapter.id ? "bg-white font-medium text-stone-900 shadow-sm" : "text-stone-500 hover:bg-white hover:text-stone-900"}`}
                                >
                                  {chapter.text}
                                </button>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </nav>
            ) : null}
          </aside>

          {/* 右：正文。行宽限制在 62 字符左右，长文才不累 */}
          <article ref={article} className="min-w-0 flex-1 overflow-y-auto bg-[#fdfcfa] px-6 py-6 md:px-10 md:py-8">
            <div className="mx-auto max-w-[62ch]">
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
                {readable}
              </ReactMarkdown>
            </div>
          </article>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-stone-200 px-6 py-12 text-center">
          <NoteIcon className="mx-auto h-6 w-6 text-stone-300" />
          <p className="mt-3 text-sm text-stone-600">这次学习还没有笔记</p>
          <p className="mt-1 text-[12px] text-stone-400">笔记会存成 notes/ 下的 .md，可以用 VS Code 直接改</p>
          <div className="mt-4 flex justify-center gap-2">
            <button
              type="button"
              className="btn btn-outline text-xs"
              onClick={() => {
                setContent(`# ${event.title}\n\n`);
                setEditing(true);
                setExists(true);
              }}
            >
              写一篇
            </button>
            <button type="button" className="btn btn-dark text-xs" onClick={() => setSourcePanel(true)}>
              用素材生成
            </button>
          </div>
        </div>
      )}

      {message ? (
        <p
          className={`mt-3 rounded-lg px-3 py-2 text-xs ${
            message.tone === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600"
          }`}
        >
          {message.text}
        </p>
      ) : null}
    </Modal>
  );
}
