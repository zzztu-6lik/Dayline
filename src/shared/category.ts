export type Category = "job" | "study" | "life";

/**
 * 按标题猜分类。猜错不可怕——用户可以改；但**必须有一个**，
 * 否则日历上就是一片灰色，看不出这天是求职还是学习。
 *
 * 规则放在 shared 里，是因为 Web / API / MCP / 导入四条路都要用同一套，
 * 以前只有网页的「说一句」会猜，AI 写进来的事件全是空标签。
 *
 * 顺序有讲究：先判求职（面试/简历这类词最具体），再判学习，剩下的归生活。
 */
const JOB_WORDS =
  /投递|投简历|投[\u4e00-\u9fa5]{2,6}|简历|面试|笔试|网申|内推|招聘|offer|HR|猎头|实习|秋招|春招|校招|社招|背调|谈薪|终面|一面|二面|三面|群面|测评/;
const STUDY_WORDS =
  /复习|预习|学习|刷题|LeetCode|算法|数据结构|论文|开题|答辩|课程|上课|讲座|实验|作业|笔记|考试|期末|期中|测验|模拟赛|竞赛|蓝桥杯|六级|四级|雅思|托福|组会|研讨|读书|看课|慕课|刷课|复盘|W\d+\s*D\d+/;
const LIFE_WORDS =
  /吃饭|午饭|晚饭|早餐|健身|跑步|运动|看病|医院|买|取快递|搬家|理发|银行|缴费|跨年|聚会|生日|旅行|出游|电影|理发/;

export function guessCategory(title: string): Category {
  const text = title.trim();
  if (!text) return "life";
  if (JOB_WORDS.test(text)) return "job";
  if (STUDY_WORDS.test(text)) return "study";
  if (LIFE_WORDS.test(text)) return "life";
  return "life";
}

/** 落库用的标签一律是中文，和网页写进去的保持一致 */
export const CATEGORY_TAG: Record<Category, string> = {
  job: "求职",
  study: "学习",
  life: "生活",
};

/** 已经有标签就尊重用户的，没有才猜 */
export function ensureTags(title: string, tags?: string[]): string[] {
  if (tags && tags.length > 0) return tags;
  return [CATEGORY_TAG[guessCategory(title)]];
}
