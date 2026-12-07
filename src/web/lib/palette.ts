import type { DaylineEvent } from "../../shared/types.ts";

export type Category = "job" | "study" | "life";

export const CATEGORY_LABEL: Record<Category, string> = {
  job: "求职",
  study: "学习",
  life: "生活",
};

export function categoryOf(event: Pick<DaylineEvent, "tags">): Category {
  const tag = event.tags[0];
  if (tag === "求职" || tag === "study" || tag === "job") return "job";
  if (tag === "学习" || tag === "life") return "study";
  return "life";
}

export function chipClass(event: DaylineEvent): string {
  const base =
    "flex w-full items-center gap-1 rounded-md border px-1.5 py-[3px] text-left text-[12px] leading-[1.15] transition";
  if (event.status === "done") {
    return `${base} border-stone-300 bg-stone-100 text-stone-500 line-through`;
  }
  switch (categoryOf(event)) {
    case "job":
      return `${base} border-indigo-100 bg-indigo-50 text-indigo-900 hover:border-indigo-200`;
    case "study":
      return `${base} border-amber-100 bg-amber-50 text-amber-900 hover:border-amber-200`;
    default:
      return `${base} border-stone-200 bg-white text-stone-700 hover:border-stone-300`;
  }
}

export function dotClass(event: DaylineEvent): string {
  switch (categoryOf(event)) {
    case "job":
      return "bg-indigo-400";
    case "study":
      return "bg-amber-400";
    default:
      return "bg-stone-300";
  }
}

export function sourceLabel(source: string): string {
  if (source.startsWith("mcp")) return "AI 写入";
  if (source.startsWith("import")) return "对话导入";
  if (source === "journal") return "学习日记";
  if (source === "seed") return "示例";
  return "网页添加";
}
