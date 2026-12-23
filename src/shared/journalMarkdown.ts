import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { toString } from "mdast-util-to-string";

const parser = unified().use(remarkParse).use(remarkGfm);

// 与 ReactMarkdown 使用同一套语法。只读顶层标题，保留源码位置用于插入和定位。
export function headingsOf(markdown: string) {
  const { children } = parser.parse(markdown);
  return children.flatMap((node, index) => {
    if (node.type !== "heading") return [];
    return [{
      level: node.depth as number, text: toString(node).trim(),
      start: node.position!.start.offset!, end: node.position!.end.offset!,
      followedByHeading: children[index + 1]?.type === "heading",
    }];
  });
}

export function sourceKey(name: string) {
  return name.trim().normalize("NFC").toLowerCase();
}

export function journalHeadings(markdown: string) {
  const items = headingsOf(markdown);
  for (const [i, item] of items.entries()) {
    const prev = items[i - 1];
    // 旧日记中，来源后紧跟的「第二晚：…」等文章标题曾与来源同级。
    if (item.level === 2 && prev?.level === 2 && prev.followedByHeading &&
        /^第[一二三四五六七八九十百零\d]+[晚夜天章课讲节篇周][：: ·]/u.test(item.text)) {
      item.level = 3;
      for (let j = i + 1; j < items.length && items[j].level > 2; j++) {
        items[j].level++;
      }
    }
  }
  return items;
}
