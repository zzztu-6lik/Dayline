<div align="center">

# Dayline

**把 AI 对话里的承诺，变成日历上真的会发生的事。**

[![CI](https://github.com/zzztu-6lik/dayline/actions/workflows/ci.yml/badge.svg)](https://github.com/zzztu-6lik/dayline/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-black.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.5-black.svg)](https://nodejs.org)

</div>

![Dayline 主界面](docs/screenshot.png)

## 它解决什么问题

用 AI 找实习、做学习计划的时候，你会跟它聊出一堆这样的句子：

> 「这周三下午三点前把字节投了」「周四复习操作系统第三章」「周五全天整理投递记录」

然后这些事就留在对话记录里，再也没有然后了。

Dayline 接住的正是这一段：**对话还在原来的地方，日程落到日历上**。它不跟你要一个新的输入习惯——你还是一样跟 AI 聊天，它负责把聊天里那些带时间的承诺挑出来、写进日历、到点提醒你。

现在它做四件事：**把对话变成日程** · **撞时间先问你** · **每天早上推到手机** · **给每件事留一篇可回看的笔记**。

## 一条规则，两个入口

整个产品只有一条核心规则，写在 [`src/shared/conflict.ts`](src/shared/conflict.ts) 里，网页、HTTP API、MCP 三处共用同一份判定，不会出现「AI 那边判一套、界面里判另一套」：

| 情况 | 结果 | 行为 |
| --- | --- | --- |
| 时间区间不重叠 | `created` | 直接写入 |
| 同一天、时间不冲突 | `merged` | 直接并入当天，不打扰你 |
| 标题和时间完全相同 | `duplicate` | 跳过，不重复写 |
| **时间区间有重叠** | `conflict` | **不写入**，进待定区，先问你 |
| **同一天、标题很像** | `similar` | **不写入**，进待定区，问你是不是同一件 |
| 两个全天事件 | `merged` | 全天表示「这天的待办」，可以并存 |

`similar` 和 `conflict` 的区别在于问法不同：前者问「同一天已经有『美团二面』了，这条『美团二面（线上）』是不是同一件事？」，后者问「这个时间段已经被占了，怎么办」。判定按标题相似度（中文用二元组＋单字集合，取大值），阈值 0.38——「美团面试」对上「面试：美团基础架构（线上）」会提醒，「面试阿里」对上「面试美团」不会。

「问」发生在两个地方，共用同一张待定表：

- **在 AI 的聊天窗口里**：`dayline_add_event` 返回冲突详情，宿主模型会把这段问出来，你答完它调 `dayline_resolve_conflict`；
- **在网页里**：页头出现「待定 N」徽标，点开就是三条路——两个都留 / 替换原来的 / 不要这条。

![冲突待定区](docs/pending.png)

## 快速开始

```bash
npm install
npm run seed     # 可选：写入 6 条示例数据，看效果用
npm run dev
```

打开 <http://localhost:5178>。

- 需要 **Node ≥ 22.5**（用了内置 `node:sqlite`），推荐 24。
- 不需要数据库服务、不需要 Docker、**没有任何原生模块编译**——`npm install` 不会要你装 Visual Studio。

生产模式：

```bash
npm run build
npm start
```

## 接进你的 AI

### 路径一：MCP 客户端（Claude Desktop / Cursor / Cherry Studio / Windsurf）

配置里加一段，路径改成你 clone 下来的位置（网页里点「接入 AI」会给你填好绝对路径的版本）：

```json
{
  "mcpServers": {
    "dayline": {
      "command": "node",
      "args": ["/absolute/path/to/dayline/src/mcp/stdio.ts"],
      "env": { "DAYLINE_DB": "/absolute/path/to/dayline/data/dayline.db" }
    }
  }
}
```

重启客户端，然后就可以直接说：

> 「帮我把这周三下午三点投字节跳动记到日历上」

它会去查今天几号、算出周三、发现 15:00 已经有面试，然后把冲突摆给你选。

它一共有六个工具：`dayline_today`（今天几号 + 今天安排，给模型算相对日期的锚点）、`dayline_list_events`、`dayline_add_event`、`dayline_pending_conflicts`、`dayline_resolve_conflict`、`dayline_write_note`（让 AI 直接把整理好的笔记写进某条日程）。

> 注意：DeepSeek / 豆包 / Kimi 的**官方网页版和 App 是封闭的**，装不了第三方工具。想「聊天时直接写日历」，得用上面这些支持 MCP 的客户端，把你的 API key 填进去——模型还是那个模型，只是换了个能装工具的壳。不想装客户端就走下面的导入。

### 路径二：对话导入（任何 AI，零配置）

豆包、Kimi、ChatGPT 网页版、你本地存的聊天记录 `.md`，都能用：

1. 页头点「导入对话」；
2. 粘贴内容，或者选一个对话文件；
3. 勾选要写入的条目 → 写入。

带 `.env` 里配了模型，就走模型抽取（理解「下周三下午三点左右」这种）；没配则走本地规则解析（只认显式写法：`3月5日 15:00`、`下周三 下午三点`、`周五全天`）。两条路写进去的事件走的是同一套冲突判定。

**导入旧对话时，相对时间按消息自己的时间戳算。** 记录里带着 `[2026-11-25 14:30]` 这种标记的话，里面的「这周三」会按 11 月 25 日算，而不是按今天——不会把三周前的承诺挪到下个月去。解析结果里日期已经在过去的，会标一个「过去」的角标，方便你判断要不要补做。

### 路径三：命令行（给 agent 用，不用装任何客户端）

[`src/cli.ts`](src/cli.ts) 把同一套工具做成了命令行。任何能执行命令的 agent——DeepSeek Harness、Claude Code、Cursor 的终端、你自己的脚本——都能用它写日历：

```bash
node src/cli.ts today
node src/cli.ts add --title "投递字节跳动" --date 2026-12-09 --start 15:00
node src/cli.ts pending
node src/cli.ts resolve --id 9957f463 --choice keep_both
```

仓库根目录的 [`AGENTS.md`](AGENTS.md) 是给 agent 看的说明书：先查今天、相对日期自己换算、**遇到冲突必须问用户**。会自动加载工作区指令文件的客户端（DeepSeek Harness 的「工作区指令加载」就是干这个的）读一遍就能照做。

不用 MCP、不用装插件，只要能跑命令就行。命令行和 MCP 调的是同一份实现，所以冲突判定不会有第二种行为。

### 别的项目怎么用（不用复制 Dayline）

Dayline 只有一份：代码在 clone 的位置，数据在 `data/dayline.db`。别的项目需要的只是一段**说明**，不是整个仓库。

```bash
# 1. 让 dayline 变成全局命令（只需要做一次）
cd /path/to/dayline && npm link

# 2. 到任何一个项目里，让它的 AI 知道怎么调
cd D:/PycharmProjects/dp
dayline init
```

`dayline init` 只会往那个项目的 `AGENTS.md` 里追加一段带 `<!-- dayline:begin -->` 标记的说明；重复执行只更新这一段，不会覆盖你原来的内容。

如果 `dayline` 提示找不到命令，说明 npm 的全局 bin 目录不在 PATH 里（Windows 默认是 `%APPDATA%\npm`），把那条路径加进用户 PATH 再重开终端；懒得改就一直用绝对路径 `node "D:/path/to/dayline/src/cli.ts"`，效果完全一样。

## 冲突协议长什么样

MCP 客户端调用 `dayline_add_event`，撞车时不会静默写入，而是返回一段可以直接念给用户听的话：

```text
⚠️ 时间冲突，这条还没有写入日历。
想加入的事件：2026-12-06 15:30–16:30「投递拼多多 · 后端实习」
已占用：
- 2026-12-06 15:00–16:00「投递字节跳动 · 后端实习」

请先问用户想怎么办，然后用 pending_id="9957f463-…" 调用
dayline_resolve_conflict。可选 choice：keep_both / replace / discard。
```

选择之后才会真正落库，并且整批写入都带 `batchId`，可以一键撤销（`POST /api/batches/:id/undo`）。

## 重复日程

「每周三复习」「每天背单词」不用一条条加。新建事件时选一个重复规则：

| 规则 | 依据 |
| --- | --- |
| 每天 | 那一天的时间 |
| 每周这一天 | `--date` 那天的星期几 |
| 工作日 | 周一到周五 |
| 每月这一天 | `--date` 是几号（31 号遇到小月跳过，不硬塞到 1 号） |

实现上不是"无限规则"，而是**先展开成真实事件写进库**（往后 4 个月），所以冲突检测、完成打卡、学习笔记、整批撤销全都照常工作，不用为重复单独写一套。每天会补一次窗口，不会滚空。

**建的时候会先校验整条**：只要未来 4 个月里有任何一次撞上已有安排，整条都不写，直接告诉你撞的是哪几天。不这么做的话，你会得到一个「每周三，但下周三没生成」的怪东西。

停掉：事件里点「停止重复」，或 `node src/cli.ts stop --event <短id>`——未来的删掉，已经发生的保留。单独删掉某一次也可以，那次不会被重新生成。

## 月视图不够用时，把那一周摊开

一个月 42 格，每格只有 148px——塞不下"周四下午到底排了几件事"。所以鼠标移到任意一周上，行的右边会浮出一个 `›`。

点它之后：**这一周吃掉整个日历区**，其他五周收成 0 高（`grid-template-rows` 的 `fr` 动画，看起来就是那一行自己长大了），上面留一个「← 返回月视图」。

展开后是真正的时间轴：

- 左边 07:00–23:00 刻度，右边七天并排，事件按时长画高度，颜色按分类
- 鼠标停在某个小时格里会浮出一个 **+**，点了就直接在那个时间点新建事件（不用先建再改时间）
- 全天的事放在列头当小条，不占时间轴
- 点任意块打开那条事件

## 每天早上一条推送

日历不打开就不会提醒你，所以 Dayline 会自己把话送到手机上。网页右上角「设置」填一个地址就行，**不用服务器、不用公网 IP**：

| 渠道 | 填什么 | 覆盖 |
| --- | --- | --- |
| **微信（Server酱）** | `SCT` 开头的 SendKey（会自动补成完整地址） | **iPhone + 安卓通吃，不装 App** |
| ntfy | `https://ntfy.sh/你的topic` | 双平台，但需要装 App |
| 飞书 / 企业微信 | 群机器人的 webhook 地址 | 双平台，已经在用的话最省事 |
| Bark | `https://api.day.app/你的key` | 只有 iPhone |
| 通用 webhook | 任何收 POST 的地址 | 自己接 |

**跨平台就选微信。** 不是因为它技术上更先进，而是因为国产安卓（小米、华为、OV）的省电策略会把自建推送 App 杀掉，而微信在白名单里——这是唯一能保证「第二天早上真的响」的渠道。代价是消息内容会经过 Server酱 的服务器。

Server酱 免费版**每天 5 条**，Dayline 一天只发 1 条，够用；要发更多就换 ntfy（自建不限量）或买它的会员。免费额度下失败也会计数，所以 Dayline 做了退避：失败后 10 分钟内不重试，一天最多试 3 次，不会把你额度刷光。

地址是按域名自动识别渠道的，填一个就行。到点推的内容长这样：

```text
Dayline · 12 月 6 日
12 月 6 日 · 周日 · 共 2 件事

15:00  投递字节跳动 · 后端实习
20:00  刷 LeetCode 每日一题

⚠ 1 条时间冲突待确认
📌 逾期 1 条：整理上周投递记录
```

一天只成功发一次；电脑晚开机几小时会补发（超过 6 小时就不打扰了）。**前提是那个时间点运行 Dayline 的电脑是开着的**——本地应用的代价，不想开电脑就得把它放到一台常开的机器上。

## 学习笔记

每件事都可以挂一篇 `.md` 笔记，日历上会显示一个小文件图标，点开就是在弹窗里看。

![学习笔记](docs/note.png)

- **存在哪**：`notes/<日期>-<标题>.md`，数据库只存文件名。文件是你的，用 VS Code 直接改，也能被 git 版本化。
- **怎么来**：① 事件里点「写一篇」，自己写；② 点「用素材生成」，把和 AI 的对话或讲义粘进去，让模型整理成笔记；③ 在 MCP 客户端里说「把今天复习进程调度整理成笔记写进去」，AI 调 `dayline_write_note`。
- **没配模型时**：生成一份结构化模板（一句话总结 / 关键点 / 没搞懂的 / 下一步），填两句就能用。
- **不会覆盖你的东西**：已经写过笔记时，模型调用失败只报错，不会拿模板盖掉原文。

## 时间都去哪了
页头点「统计」，按周或按月看时长分布。

- **只算有开始和结束时间的事件**。全天事件单独计数，不掺进小时数里——否则一天就算 24 小时，统计立刻失真
- **「计划」和「已完成」分开报**。只报计划数会让你以为真学了 12 小时，两个数的差才是这周欠下的
- 分类占比、每日柱状图、最长的那几段

数据全在本地算，不上传任何东西。

## 配置

复制 `.env.example` 为 `.env`，启动脚本会自动加载。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `5178` | 服务端口 |
| `DAYLINE_DB` | `./data/dayline.db` | SQLite 文件位置（WAL 模式，网页和 MCP 两个进程可同时读写） |
| `DAYLINE_LLM_BASE_URL` | `https://api.deepseek.com/v1` | 任何 OpenAI 兼容端点 |
| `DAYLINE_LLM_API_KEY` | 空 | 留空 = 不联网，只用规则解析 |
| `DAYLINE_LLM_MODEL` | `deepseek-chat` | 模型名 |
| `DAYLINE_PUSH_URL` | 空 | 早报推送地址（也能在网页设置里填，那边优先） |
| `DAYLINE_PUSH_TIME` | `08:00` | 早报发送时间 |
| `DAYLINE_NOTES` | `./notes` | 学习笔记存放目录 |

时区跟随运行机器的系统时区。

模型也可以直接在网页「设置 → AI 模型」里填，那边的值优先于 `.env`。**本机 Ollama 不用填 key**：接口地址写 `http://localhost:11434/v1`，模型填 `ollama list` 里出现的名字（比如 `qwen2.5:14b`），点「测试连接」会顺手把本机装了的模型列出来让你点选。

## HTTP API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查，顺便返回今天日期 |
| `GET` | `/api/events?from&to` | 按区间读事件（毫秒时间戳） |
| `POST` | `/api/events` | 新增，返回 `created / merged / duplicate / conflict / similar`；带 `repeat` 时按重复规则建系列 |
| `PATCH` | `/api/events/:id` | 改标题、时间、备注、完成状态 |
| `DELETE` | `/api/events/:id` | 删除（重复日程的单次会留墓碑，不再长回来） |
| `DELETE` | `/api/series/:id` | 停止重复：删未来的、留已经发生的 |
| `GET` | `/api/stats?from&to` | 时长统计：分类、每日、完成率、最长的几段 |
| `GET` | `/api/pending` | 待定冲突列表 |
| `POST` | `/api/pending/:id/resolve` | `{ choice: keep_both \| replace \| discard }` |
| `POST` | `/api/import/parse` | 对话文本 → 候选事件（不落库） |
| `POST` | `/api/import/commit` | 候选事件 → 入库 |
| `GET` | `/api/batches` | 最近的写入批次 |
| `POST` | `/api/batches/:id/undo` | 撤销一整批 |
| `GET` | `/api/summary` | 今天 + 逾期 + 待定数量 |
| `GET` | `/api/events/:id/note` | 读这篇笔记 |
| `PUT` | `/api/events/:id/note` | 保存笔记（写进 `notes/`） |
| `DELETE` | `/api/events/:id/note` | 删掉笔记 |
| `POST` | `/api/events/:id/note/generate` | `{ source }` → 模型整理或模板 |
| `GET` | `/api/settings` | 早报 / 模型配置（密钥只回传"有没有配"，不回传内容） |
| `PUT` | `/api/settings` | 改开关 / 时间 / 推送地址 / 模型 |
| `POST` | `/api/push/test` | 立刻发一条，验证渠道通不通 |
| `POST` | `/api/llm/test` | 用当前配置真发一句话，验证模型通不通 |

## 备份与迁移

`data/dayline.db` 一个文件就是全部数据，但直接拷文件容易漏掉 `notes/`。所以有正经的备份出口：

```bash
node src/cli.ts export --out backup.json     # 事件 + 重复规则 + 笔记 + 设置
node src/cli.ts restore --file backup.json --yes
```

网页上「设置 → 数据备份」也有同样两个按钮，恢复前会二次确认。

**备份里不含推送地址和模型密钥**——它们是凭证，不该跟着文件到处传。恢复后重新填一次就行。

恢复是**整库替换**，不是合并：先清空当前事件、系列、待定、批次，再写入备份内容。所以它是一个"回滚"工具，不是你两台机器之间的同步方案。

## 目录结构

```text
src/
  shared/          前后端共用的纯逻辑（冲突引擎、日期工具、类型、推送渠道识别）
  server/          Hono 单进程：/api + 静态资源 + MCP 工具实现
  mcp/stdio.ts     MCP stdio 入口，给桌面客户端用
  cli.ts           命令行入口，给 agent 和脚本用
  web/             React + Tailwind 的月视图界面
notes/             学习笔记（.md，git 忽略）
tests/             只测冲突引擎——这是唯一不允许错的逻辑
```

## 测试

```bash
npm test          # 46 个用例
npm run typecheck
```

三个测试文件，测的都是"错了就静默出错"的纯逻辑：

| 文件 | 用例 | 覆盖 |
| --- | --- | --- |
| `tests/conflict.test.ts` | 24 | 重复 / 合并 / 重叠 / 全天 / 相邻不算冲突 / 相似标题的阈值边界 |
| `tests/extract.test.ts` | 11 | 从对话抽事件、标题裁剪、消息时间戳锚定 |
| `tests/recurrence.test.ts` | 11 | 每天 / 每周 / 工作日 / 每月 / 31 号跳月 / 结束时间 |

## 已知边界

- **规则解析只认显式时间**：`3月5日 15:00`、`下周三 下午三点`、`周五全天`。想要理解「大概三点左右吧」，得配模型。
- **全天事件不参与冲突判定**：全天表示「这天要做」，和任何定时事件都可以并存。
- **单机单用户**：数据就在本地 SQLite 里，没有账号系统。
- **时区**：跟随系统，没有做跨时区换算。
- **早报需要电脑开着**：它是本地进程在推，不是云服务。
- **手机日历订阅**：还没做 `calendar.ics`，因为那需要一个手机能访问到的地址（内网穿透或常开服务器）。
- **重复日程只预生成 4 个月**：靠每次启动和每天一次的补窗口，不会无限铺开。
- **重复系列只在创建时校验冲突**：之后你手动往某一天加了别的安排，系统不会回头拦。
- **改重复日程只有两种**：改单次，或者停掉整条重建；没有"改这条及以后"。

## Roadmap

按"你每天会不会用到"排的，不是按技术难度：

- [ ] **拖拽改时间**：展开的周视图里按住块上下拖、拉底边改时长
- [ ] **数据导出 / 导入**：整个库备份成 JSON，换机器或重装时用（现在只能手动拷 `data/dayline.db`）
- [ ] **搜索**：按标题搜事件、按内容搜笔记
- [ ] **重复规则的其余形态**：每两周、每月最后一天、第几个周几；以及结束日期
- [ ] **编辑整条系列**：改一次影响以后所有
- [ ] 浏览器插件（网页版 AI 回复下面加「存进日历」）
- [ ] `calendar.ics` 订阅（手机自带日历里也能看到）
- [ ] MCP 的 HTTP transport（给不方便跑 stdio 的客户端）
- [ ] PWA 通知（要 HTTPS + 域名，投入产出比最低）
- [ ] 多设备同步 / 日历双向同步（Google / Outlook）

## 隐私

- 不配 `DAYLINE_LLM_API_KEY` 时，导入全程在本机完成，**不联网**。
- 配了模型，对话文本会发给你自己配置的那个服务——里面可能有公司名和你的计划。介意的话就用规则模式。
- 事件只存在 `data/dayline.db` 这一个文件里，删了就没了。

## License

[MIT](LICENSE)
