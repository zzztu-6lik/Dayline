import { describe, expect, it } from "vitest";
import { leadingStamp, ruleExtract } from "../src/server/extract.ts";

/** 2026-12-06 是周日，用来钉死「这周三」「下周三」的换算 */
const NOW = new Date(2026, 11, 6, 10, 0, 0).getTime();

const TRANSCRIPT = `我：我想投字节跳动的后端实习，你帮我看看简历怎么改？
AI：可以。你的项目里有 RPC 框架，建议把 QPS 从 1.2k 提到 4k 这个结果写在第一条。
    另外这周三下午三点前把简历投出去，走官网内推链接会快一些。
我：好。那这几天我还想复习一下操作系统。
AI：那周四 10:00 复习进程调度那一章，重点是时间片轮转和多级反馈队列。
    周五全天整理一下这周的投递记录，顺便把美团也投了。
我：面完大概什么时候能有结果？
AI：一般一周内。你可以下周三下午 2:00 跟进一下进度，别忘了。`;

describe("ruleExtract：把对话拆成事件", () => {
  const events = ruleExtract(TRANSCRIPT, NOW);

  it("抽出四件事", () => {
    expect(events).toHaveLength(4);
  });

  it("标题只保留真正要做的那一小句", () => {
    expect(events.map((event) => event.title)).toEqual([
      "把简历投出去",
      "复习进程调度那一章",
      "整理一下这周的投递记录",
      "跟进一下进度",
    ]);
  });

  it("该全天的全天，该有时间的有时刻", () => {
    expect(events.map((event) => event.allDay)).toEqual([false, false, true, false]);
  });

  it("时刻按中文说法换算正确", () => {
    const hours = events.filter((event) => !event.allDay).map((event) => new Date(event.startMs).getHours());
    expect(hours).toEqual([15, 10, 14]);
  });

  it("对话里的闲聊不会被误抽", () => {
    expect(ruleExtract("我：我想投字节跳动的后端实习，你帮我看看简历怎么改？", NOW)).toHaveLength(0);
  });

  it("「下周三」比「这周三」晚一周", () => {
    const thisWeek = new Date(events[0].startMs).getDate();
    const nextWeek = new Date(events[3].startMs).getDate();
    expect(nextWeek - thisWeek).toBe(7);
  });
});

describe("历史对话按消息时间戳换算相对时间", () => {
  it("带括号的时间戳会被认出来", () => {
    const stamp = leadingStamp("[2026-11-25 14:30] 我：这周三投字节");
    expect(stamp?.ms).toBe(new Date(2026, 10, 25, 14, 30).getTime());
    expect(stamp?.rest).toBe("我：这周三投字节");
  });

  it("行首的完整日期是事件本身，不是消息时间戳", () => {
    expect(leadingStamp("2026-12-09 10:00 面试")).toBeNull();
  });

  it("「这周三」按消息发出那天算，不是按今天算", () => {
    // 2026-11-25 是周三；如果按 NOW（12-06 周日）算会变成 12-09
    const events = ruleExtract("[2026-11-25 14:30] 我：这周三下午三点投字节", NOW);
    expect(events).toHaveLength(1);
    expect(events[0].startMs).toBe(new Date(2026, 10, 25, 15, 0).getTime());
  });

  it("时间戳单独一行、正文在下一行也能接上", () => {
    const events = ruleExtract("2026-11-25 14:30\n我：这周三下午三点投字节", NOW);
    expect(events[0].startMs).toBe(new Date(2026, 10, 25, 15, 0).getTime());
  });

  it("没有时间戳时仍然按今天算", () => {
    // 只说「周三」= 最近的那次周三
    const events = ruleExtract("我：周三下午三点投字节", NOW);
    expect(events[0].startMs).toBe(new Date(2026, 11, 9, 15, 0).getTime());
  });

  it("「这周三」按自然周算：周日说这周三，是已经过去的那个周三", () => {
    const events = ruleExtract("我：这周三下午三点投字节", NOW);
    expect(events[0].startMs).toBe(new Date(2026, 11, 2, 15, 0).getTime());
  });
});

describe("模型抽不出来时退回规则", () => {
  it("模型返回空，规则能认的句子仍然能进", async () => {
    const { extractCandidates } = await import("../src/server/extract.ts");
    // forced = null 走规则；这里直接验证规则本身认得这句话
    const res = await extractCandidates("12月17日早上9点开会", Date.now(), null);
    expect(res.candidates.length).toBeGreaterThan(0);
    expect(res.engine).toBe("rule");
  });
});

describe("学习日记按 AI 分块", () => {
  it("保留正文，文章和章节都在来源之下，不生成时间目录", async () => {
    const { formatJournalEntry } = await import("../src/server/journal.ts");
    expect(formatJournalEntry("完成 MCP 复盘")).toBe("完成 MCP 复盘");
    expect(formatJournalEntry("# 标题\n## 章节\n内容")).toBe("### 标题\n#### 章节\n内容");
    expect(formatJournalEntry("章节\n---\n内容")).toBe("### 章节\n内容");
  });

  it("同一来源写两次，堆在自己那一块里", async () => {
    const { insertIntoBlock } = await import("../src/server/journal.ts");
    const once = insertIntoBlock("# 2026-12-08 学习日记\n\n> 说明\n", "## DSH", "第一段");
    const twice = insertIntoBlock(once, "## DSH", "第二段");
    expect(twice).toContain("## DSH\n\n第一段\n\n第二段");
    expect(twice.match(/## DSH/g)?.length).toBe(1);
  });

  it("重复来源回到原组，空来源和示例不进入目录，重名章节各自对应实际渲染的标题", async () => {
    const { noteOutline, components } = await import("../src/web/components/NoteModal.tsx");
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { default: Markdown } = await import("react-markdown");
    const doc = ["## DSH", "## codex", "## 第二晚：目录", "### 复盘", "内容",
      "```md", "## Kimi", "### 15:42 学习记录", "```", "## DSH", "### 复盘", "练习",
      "## CODEX", "### 16:20 学习记录", "旧记录", "### 复盘", "总结", "## 空白"].join("\n");
    const groups = noteOutline(doc, true);
    expect(groups.map(g => [g.source.text, ...g.chapters.map(c => c.text)])).toEqual([
      ["codex", "第二晚：目录", "复盘", "复盘"], ["DSH", "复盘"],
    ]);
    const html = renderToStaticMarkup(createElement(Markdown, { components }, doc));
    const ids = groups.flatMap(g => [g.source, ...g.chapters]).map(h => h.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(html.split('id="' + id + '"')).toHaveLength(2);
  });

  it("跨来源追加忽略代码和引用，匹配大小写并兼容 Windows 换行", async () => {
    const { insertIntoBlock } = await import("../src/server/journal.ts");
    const sample = "## 一个来源\r\n~~~md\r\n## DSH\r\n~~~\r\n> ## DSH";
    const once = insertIntoBlock(sample, "## DSH", "旧内容");
    const next = insertIntoBlock(once + "\n## 其他\n内容", "## dsh", "新内容");
    expect(next).toBe(sample + "\n\n## DSH\n\n旧内容\n\n新内容\n\n## 其他\n内容");
  });

  it("不同来源各占一块，互不覆盖", async () => {
    const { insertIntoBlock } = await import("../src/server/journal.ts");
    let text = insertIntoBlock("# 日记\n", "## DSH", "DSH 的内容");
    text = insertIntoBlock(text, "## Kimi", "Kimi 的内容");
    expect(text).toContain("## DSH\n\nDSH 的内容");
    expect(text).toContain("## Kimi\n\nKimi 的内容");
  });

  it("往已有块里追加，不会掉到别人块里去", async () => {
    const { insertIntoBlock } = await import("../src/server/journal.ts");
    let text = insertIntoBlock("# 日记\n", "## DSH", "旧的");
    text = insertIntoBlock(text, "## Kimi", "Kimi 的");
    text = insertIntoBlock(text, "## DSH", "新的");
    const dsh = text.slice(text.indexOf("## DSH"));
    expect(dsh.indexOf("新的")).toBeLessThan(dsh.indexOf("## Kimi"));
  });
});

describe("笔记目录的标题清洗", () => {
  it("按实际 Markdown 解析代码、强调与链接，普通笔记不合并同名标题", async () => {
    const { noteOutline } = await import("../src/web/components/NoteModal.tsx");
    const groups = noteOutline("## **重点**\n### 看 [文档](https://x.y) 和 `_coerce`\n## 重点", false);
    expect(groups.map(g => g.source.text)).toEqual(["重点", "重点"]);
    expect(groups[0].chapters[0].text).toBe("看 文档 和 _coerce");
  });
});

describe("口语里的日期和时间写法", () => {
  it("12.12 这种点号日期", async () => {
    const { ruleExtract } = await import("../src/server/extract.ts");
    const c = ruleExtract("12.12号15点到17:25英语六级")[0];
    expect(c).toBeTruthy();
    expect(c.title).toBe("英语六级");
    const d = new Date(c.startMs);
    expect([d.getMonth() + 1, d.getDate(), d.getHours()]).toEqual([12, 12, 15]);
    expect(c.endMs).not.toBeNull();
    const end = new Date(c.endMs as number);
    expect([end.getHours(), end.getMinutes()]).toEqual([17, 25]);
  });

  it("只给日号，月份按最近的将来算", async () => {
    const { ruleExtract } = await import("../src/server/extract.ts");
    const c = ruleExtract("18号下午两点模拟赛", new Date(2026, 11, 9, 10).getTime())[0];
    expect(c.title).toBe("模拟赛");
    const d = new Date(c.startMs);
    expect([d.getMonth() + 1, d.getDate(), d.getHours()]).toEqual([12, 18, 14]);
  });

  it("上午 10 点这种中文时段", async () => {
    const { ruleExtract } = await import("../src/server/extract.ts");
    const c = ruleExtract("22号上午10点开组会", new Date(2026, 11, 9, 10).getTime())[0];
    expect(c.title).toBe("开组会");
    expect(new Date(c.startMs).getHours()).toBe(10);
  });

  it("只说时段不说几点，标题里不留「下午」", async () => {
    const { ruleExtract } = await import("../src/server/extract.ts");
    const c = ruleExtract("明天下午投星野科技", new Date(2026, 11, 9, 10).getTime())[0];
    expect(c.title).toBe("投星野科技");
    expect(c.allDay).toBe(true);
  });
});

describe("一行里塞多件事", () => {
  it("逗号分隔、每段都有日期，各自成一条", async () => {
    const { ruleExtract } = await import("../src/server/extract.ts");
    const list = ruleExtract(
      "12.12号15点到17:25英语六级，18号下午两点模拟赛，22号上午10点开组会",
      new Date(2026, 11, 9, 10).getTime(),
    );
    expect(list.map((c) => c.title)).toEqual(["英语六级", "模拟赛", "开组会"]);
    expect(new Date(list[0].startMs).getDate()).toBe(12);
    expect(new Date(list[1].startMs).getDate()).toBe(18);
    expect(new Date(list[2].startMs).getDate()).toBe(22);
  });

  it("只有一段带日期时不拆（开会，讨论预算）", async () => {
    const { ruleExtract } = await import("../src/server/extract.ts");
    const list = ruleExtract("12月20日下午三点开会，讨论预算和排期", new Date(2026, 11, 9, 10).getTime());
    expect(list.length).toBe(1);
    expect(list[0].title).toBe("开会");
  });
});

describe("按标题猜分类", () => {
  it("求职类", async () => {
    const { guessCategory } = await import("../src/shared/category.ts");
    for (const t of ["投递星野科技", "星野科技 · 一面", "HR 谈薪", "周四面试复盘面试问题"]) {
      expect(guessCategory(t)).toBe("job");
    }
  });

  it("学习类", async () => {
    const { guessCategory } = await import("../src/shared/category.ts");
    for (const t of ["英语六级", "模拟赛", "开组会", "期末考操作系统", "复习《操作系统》第三章", "刷 LeetCode"]) {
      expect(guessCategory(t)).toBe("study");
    }
  });

  it("生活类和不认识的都归生活", async () => {
    const { guessCategory } = await import("../src/shared/category.ts");
    for (const t of ["取快递", "吃晚饭", "随便一件事"]) {
      expect(guessCategory(t)).toBe("life");
    }
  });

  it("已经有标签就尊重用户的", async () => {
    const { ensureTags } = await import("../src/shared/category.ts");
    expect(ensureTags("英语六级", ["生活"])).toEqual(["生活"]);
    expect(ensureTags("英语六级", [])).toEqual(["学习"]);
    expect(ensureTags("英语六级")).toEqual(["学习"]);
  });
});
