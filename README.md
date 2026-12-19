<div align="center">

# Dayline

**把 AI 对话里的承诺，变成日历上真的会发生的事。**

你说「这周三下午三点投字节」，它真的排进日历、到点真的会响。

[![CI](https://github.com/zzztu-6lik/Dayline/actions/workflows/ci.yml/badge.svg)](https://github.com/zzztu-6lik/Dayline/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-black.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.18-black.svg)](https://nodejs.org)
[![Tests](https://img.shields.io/badge/tests-automated-black.svg)](tests)
[![Deps](https://img.shields.io/badge/%E5%8E%9F%E7%94%9F%E6%A8%A1%E5%9D%97-0-black.svg)](#5-分钟上手)

</div>

![Dayline 主界面](docs/screenshot.png)

<sub>一张图看全：月视图 · 今天的清单（带来源标签和笔记）· 逾期未完成 · 撞时间的待定 · 一句话输入框</sub>

---

## 目录

- [30 秒看懂](#30-秒看懂)
- [为什么不是"又一个日历"](#为什么不是又一个日历)
- [适合谁，不适合谁](#适合谁不适合谁)
- [5 分钟上手](#5-分钟上手)
- [功能（由浅入深）](#功能由浅入深)
  - [1. 月视图](#1-月视图一眼看完这个月)
  - [2. 一句话加事件](#2-一句话加事件)
  - [3. 搜索](#3-搜索)
  - [4. 把那周摊开：时间轴 / 拖拽 / 拉伸](#4-把那周摊开时间轴--拖拽--拉伸)
  - [5. 冲突先问](#5-冲突先问)
  - [6. 接进你的 AI](#6-接进你的-ai三条路)
  - [7. 提醒：早报 + 到点 + 电脑通知](#7-提醒早报--到点--电脑通知)
  - [8. 学习日记](#8-学习日记跨对话留档)
  - [9. 笔记 / 统计 / 备份](#9-笔记--统计--备份)
  - [10. 局域网访问](#10-局域网访问手机先这样看)
- [配置](#配置)
- [HTTP API](#http-api)
- [架构](#架构)
- [测试](#测试)
- [已知边界](#已知边界)
- [Roadmap](#roadmap)
- [隐私](#隐私)

---

## 30 秒看懂

用 AI 找实习、做学习计划时，你会聊出一堆这样的话：

> 「这周三下午三点前把字节投了」「周四复习操作系统第三章」「周五全天整理投递记录」

**然后它们就留在对话记录里了。**

Dayline 接住的正是这一段——**对话还在原来的地方，日程落到日历上**：

```bash
node src/cli.ts add --title "投递字节跳动" --date 2026-12-09 --start 15:00
```

一个本地网页 + 一个 SQLite 文件。数据不上云，没有账号，随时能导出成 JSON 带走。

## 为什么不是"又一个日历"

|  | 手机自带日历 | Dayline |
| --- | --- | --- |
| 事件从哪来 | 你自己想起来去敲 | **AI 在对话里替你写**（MCP） |
| 撞时间怎么办 | 覆盖，或者你自己发现 | **不写入，先问你**：留两个？替掉？还是不要 |
| 提醒 | 要手动设闹钟 | 早报推微信 + **到点弹电脑**，电脑通知不花钱 |
| 学习记录 | 没有 | **一天一篇日记**，不管在哪个对话里学的，都并进同一个文件 |
| 数据在哪 | 厂商服务器 | `data/dayline.db`，一个文件，删了就没 |

一句话：**普通日历是记事板，Dayline 是对话的落点。**

## 适合谁，不适合谁

**适合：**

- 每天用 AI 学东西、找工作、做计划，但**聊完就散**的人
- 愿意跑一条 `npm run dev`，不排斥命令行
- 在乎数据在自己机器上

**不适合：**

- 要多人协作、共享日历的
- 手机重度用户，且完全不想碰电脑的（Dayline 的宿主是**你电脑上的一个进程**）
- 想要 Google Calendar 双向同步的（没做，也不打算先做）

## 5 分钟上手

**前置**：Node.js **≥ 22.18**（用了内置 `node:sqlite`，推荐 24）。

```bash
git clone https://github.com/zzztu-6lik/Dayline.git
cd dayline
npm install          # 没有任何原生模块，不会让你装 Visual Studio
npm run seed         # 可选：塞 6 条示例数据，先看效果
npm run dev
```

打开 **<http://localhost:5178>**。

想让服务一直开着（手机、AI 客户端随时能查），双击仓库根目录的 **`start.cmd`**——它在后台起一个常驻进程，关掉终端也不会停。

生产模式：

```bash
npm run build
npm start
```

**遇到问题先看这里：**

| 现象 | 原因 / 解决 |
| --- | --- |
| `node:sqlite` 找不到 | Node 版本低于 22.18，升级 Node |
| 端口被占 | `$env:PORT='5179'` 后运行 `npm run dev` |
| 页面空白 | 先 `npm run build`（生产模式要有 dist） |
| 想清空重来 | 删掉 `data/dayline.db*` |
| 时间不对 | 跟随系统时区，检查系统时区 |

---

## 功能（由浅入深）

### 1. 月视图：一眼看完这个月

- 一格一天，最多显示 3 条，多出来显示「+N 个」
- 今天高亮，点任意格子选中那天，右侧显示那天的清单
- **滚轮翻月**：鼠标在日历上往下滚 = 下个月，往上滚 = 上个月（300ms 内只翻一次）
- 换月时**六行依次落位**（每行晚 55ms），不是硬切

### 2. 一句话加事件

日历上方有一条输入框：

```
✎  说一句：明天下午三点投字节跳动              回车记上
```

敲完回车，它解析出时间、写进日历。分类按标题猜（投递/面试 → 求职，复习/刷题 → 学习，其余生活），猜错点开改。

**比打开弹窗快在哪**：不用选日期、不用填时间——一句话里本来就有。

### 3. 搜索

页头右侧「搜日程…」，标题和备注都能搜，结果按时间倒序。点结果直接跳到那个月那天，并打开那条事件。

![搜索](docs/search.png)

### 4. 把那周摊开：时间轴 / 拖拽 / 拉伸

![展开的周视图](docs/week.png)

鼠标移到任意一周，行右边会浮出一个 `›`。点它，**这一周吃掉整个日历区**，其他五周收成 0 高。

展开后是真正的时间轴：左边 07:00–23:00 刻度，右边七天并排，事件按时长画高度。

| 操作 | 效果 |
| --- | --- |
| 鼠标停在某个小时格 | 浮出 **+**，点了直接在那个时间点新建 |
| **按住整块拖动** | 改时间；横着拖就换天；15 分钟吸附；一张幽灵卡跟着鼠标 |
| **拖上/下边缘** | 拉伸改开始/结束，**最短 30 分钟**，拖动中色块实时变形 |
| 点任意块 | 打开那条事件 |

拖动全程有提示：幽灵卡上写着「周三 10:15」「开始 09:45」「结束 11:30」，松手前就知道落点。

### 5. 冲突先问

整个产品只有**一条核心规则**，写在 [`src/shared/conflict.ts`](src/shared/conflict.ts) 里，网页、HTTP API、CLI、MCP 共用同一份判定——不会出现「AI 那边判一套、界面里判另一套」。

| 情况 | 结果 | 行为 |
| --- | --- | --- |
| 时间不重叠 | `created` | 直接写入 |
| 同一天、时间不冲突 | `merged` | 并入当天，不打扰你 |
| 标题和时间完全相同 | `duplicate` | 跳过 |
| **时间区间重叠** | `conflict` | **不写入**，进待定区，先问你 |
| **同一天、标题很像** | `similar` | **不写入**，问你是不是同一件 |
| 两个全天事件 | `merged` | 全天表示"这天要做"，可以并存 |
| 旧的那条**已完成** | `created` | **已完成的事不再占用时间**，那个时段就是空的 |

「问」发生在两个地方，共用同一张待定表：

- **AI 的聊天窗口里**：工具返回冲突详情，模型问完你，再调 `resolve`
- **网页里**：页头出现「待定 N」，点开三条路——都留 / 替换 / 不要

相似判定用中文二元组 + 单字集合取大值，阈值 0.38：「美团面试」对上「面试：美团基础架构（线上）」会提醒，「面试阿里」对上「面试美团」不会。

### 6. 接进你的 AI（三条路）

> **先分清两件事，不然很容易配错。**
>
> | | 谁干活 | 要不要你的 key |
> | --- | --- | --- |
> | **解析日程**（「下周三左右投简历」→ 具体哪天几点） | Dayline 自己：**规则解析**，认得 `12.12`、`15点到17:25`、`明天下午三点` 这类写法，毫秒出结果、**不联网** | 只有规则抽不出（「月底之前」这种模糊说法）才调模型，要 key |
> | **写学习笔记**（今天学了什么） | **你的 AI 客户端**（DSH / Kimi / Claude…），它自己生成内容，再调 `dayline_journal` 存进来 | 不要，Dayline 不生成笔记 |
>
> 所以「解析模型」是**可选**的：不填也能用，只是遇到模糊说法会抽不出；填了 DeepSeek 或换成不联网的本机 Ollama 都行。

#### 路径一：MCP 客户端——聊天时直接写

点页头「接入 AI」会给你一段**填好你本机绝对路径**的配置，复制走就行：

![接入 AI](docs/mcp.png)

支持 MCP 的客户端（**Claude 桌面版 / ChatGPT 桌面版 Work 模式 / Kimi Work / Cursor / Cherry Studio**）加一段配置就行：

```json
{
  "mcpServers": {
    "dayline": {
      "name": "dayline",
      "command": "node",
      "args": ["D:/path/to/dayline/src/mcp/stdio.ts"]
    }
  }
}
```

> **接不上怎么办？** 症状是「AI 说已经记好了，但网页里没有」。
> 先核对客户端工具列表中的 `dayline_today` 和 `dayline_week`，再检查工具调用结果、数据库路径及写入权限。
> 若客户端和网页使用不同数据库，请在 MCP 配置中指定相同的绝对路径。
>
> ```json
> "env": { "DAYLINE_DB": "D:/path/to/dayline/data/dayline.db" }
> ```
>
> 连接失败请报告 MCP 错误并停止，桌面 AI 不切换到 HTTP 或命令行。

重启客户端，然后直接说：

> 「帮我把这周三下午三点投字节跳动记到日历上」

它自己去查今天、算周三、发现 15:00 有面试，然后把冲突摆给你选。

查询本周或下周用 `dayline_week`（week 传 this 或 next），命令行用 `node src/cli.ts week --week next`。每周从周一到周日。

`dayline_list_events` 和 CLI 的 `list` 现在包含结束日期当天。旧脚本若多传了一天，请改为实际结束日期。单日查询可传相同的 from 和 to。

其他工具包括 `dayline_today`、`dayline_add_event`、`dayline_pending_conflicts`、`dayline_resolve_conflict`、`dayline_stop_series`、`dayline_write_note`、`dayline_journal`。

#### 哪些客户端能接（按实测状态分）

**只列实测过的，没试过的明确标出来。**

| 客户端 | 状态 | 怎么接 | 说明 |
| --- | --- | --- | --- |
| **Kimi Work**（桌面版） | ✅ **实测可用** | `mcp.json` | 说一句就写进日历，已验证 |
| **Cherry Studio** | ✅ **实测可用** | 设置 → MCP → 从 JSON 导入 | 需要 `"name"` 字段（见下） |
| **DSH**（DeepSeek Harness） | ✅ **实测可用** | `cordis.patch.yml` 加一条插件配置 | profile 级，**一次配置所有项目所有对话生效** |
| Codex（原 ChatGPT 桌面版） | ⚠️ **能读、写入被吞** | `~/.codex/config.toml` | 查得到日程，但写事件会失败；原因在它自己的沙箱 |
| Claude Desktop · Cursor · Cline · Roo Code | ❓ **未实测** | 标准 `mcpServers` 配置 | 协议是标准的，理论上可用，但我没在你机器上验过 |
| **DeepSeek / ChatGPT / 豆包 官方网页版和 App** | ❌ 不支持 | — | 封闭，不开放第三方工具 |

**这是客户端的限制，不是 Dayline 的漏洞**——MCP 是"客户端支持工具协议"这件事，模型本身（DeepSeek 也好 GPT 也好）不具备"记住有什么工具"的机制，工具清单是客户端在每次对话开始时塞给模型的。

所以想**一次配好、所有对话所有项目都能用**，只有一条路：**用支持 MCP 的客户端**（Cherry Studio / Kimi Work / Claude Desktop），而且**别用官方网页版**。

##### 用 Cherry Studio 接（推荐，因为它能用你自己的 DeepSeek key）

**第一步：配模型**

装 Cherry Studio → 设置 → **模型服务** → 选 DeepSeek → 填你的 API Key → 点「检测」确认连通。

**第二步：加 MCP 服务器**

设置 → 左侧「工具」→ **MCP** → 右上角 **「+ 添加」** → 选 **「从 JSON 导入」**：

![Cherry Studio 的 MCP 设置页](docs/cherry-mcp.png)

把下面这段粘进弹框，点「确认」：

![从 JSON 导入](docs/cherry-import.png)

```json
{
  "mcpServers": {
    "dayline": {
      "name": "dayline",
      "command": "node",
      "args": ["D:\\PycharmProjects\\schema_assistant\\src\\mcp\\stdio.ts"]
    }
  }
}
```

> **为什么比标准配置多一个 `"name"`**：Cherry Studio 的校验 schema 把 `name` 标成了必填（`zod.string().min(1)`），而标准 MCP 配置里 `name` 是由 `mcpServers` 的键名推出来的、不需要写。
> 它的代码里本来有"没 name 就用键名补"的逻辑，但那段跑在**校验之后**，所以只写 `command` + `args` 会报「无效输入，请检查 JSON 格式」。
> 换成 Claude Desktop / Cursor / Kimi Work 时，`"name"` 可以删掉（那些客户端不要求）。

**第三步：重启 Cherry Studio**，新开一个对话，说「今天有什么安排」。

> 重启是必须的——MCP 服务器是客户端启动时连的，不重启不会加载新配置。
>
> 右上角「+ 添加」里还有「快速创建」，那个是逐项填（名称 / 命令 / 参数），效果一样但慢；**用「从 JSON 导入」最快**。

> **路径怎么填**：`args` 里那串是**这个仓库的绝对路径**（指向 `src/mcp/stdio.ts`），不是你的笔记目录。
> 它和「设置 → 学习日记位置」是两回事：
> - MCP 的路径 = Dayline 从哪启动
> - 日记路径 = 文件写到哪
>
> 两边读写的是**同一个** `data/dayline.db`，所以数据天然是一致的，不用对齐。
>
> **key 也不用对齐**：Cherry Studio 里的 key 是给聊天模型用的，Dayline 设置里的 key 是给"解析日程"用的，两个互不相干，可以填同一个，也可以只填一个。

##### 用 DSH（DeepSeek Harness）接——一次配置，全局生效

DSH 没有图形化的 MCP 入口，但有配置层。编辑：

```
C:\Users\<你的用户名>\.dsh\profiles\desktop\cordis.patch.yml
```

在末尾追加一条：

```yaml
- insert:
    - id: mcp-dayline
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: dayline
        transport: stdio
        command: "C:\\Program Files\\nodejs\\node.exe"
        args: ["D:\\PycharmProjects\\schema_assistant\\src\\mcp\\stdio.ts"]
        failOnStartupError: false
```

然后**完全退出 DSH 再打开**（关窗口不算）。之后所有工作区、所有新对话都能直接调用 `mcp__dayline__dayline_today` 这些工具。

> `command` 写 node 的**绝对路径**，不要写 `node`——DSH 是图形界面启动的，PATH 可能和终端不同。

不想装客户端，就手动导入对话。

#### 路径二：对话导入——任何 AI，零配置

1. 页头点「导入对话」
2. **把对话文件拖进去**（支持一次多个 `.md` / `.txt` / `.json`），或者直接粘贴
3. 勾选要写入的条目 → 写入

![从对话导入](docs/import.png)

还能**选这次用谁来抽**：自动 / 只用规则（不联网）/ 当前设置的模型 / 本机 Ollama 里任意一个。选本地模型时整段对话不出本机。

一句话输入（`说一句`）默认**先走规则**，毫秒级；只有规则抽不出时才叫模型。所以日常敲「明天下午三点开会」根本不会联网。

**导入旧对话时，相对时间按消息自己的时间戳算**：记录里带 `[2026-11-25 14:30]`，里面的「这周三」就按 11 月 25 日算，不会把三周前的承诺挪到下个月。

#### 开发者命令行（仅用于人工调试和维护）

```bash
node src/cli.ts today
node src/cli.ts add --title "投递字节跳动" --date 2026-12-09 --start 15:00 --remind 15
node src/cli.ts journal --content "今天搞懂了 outbox 的崩溃重放" --source DSH
node src/cli.ts pending
node src/cli.ts resolve --id 9957f463 --choice keep_both
```

仓库根目录的 [`AGENTS.md`](AGENTS.md) 是给 agent 看的说明书：先查今天、相对日期自己换算、**遇到冲突必须问用户**。

**别的项目怎么用**（不用复制 Dayline）：

```bash
cd /path/to/dayline && npm link      # 一次
cd D:/PycharmProjects/dp && dayline init   # 每个项目一次
```

`dayline init` 只往那个项目的 `AGENTS.md` 追加一段带标记的说明，重复执行只更新这一段。

### 7. 提醒：早报 + 到点 + 电脑通知

**早报**——每天早上一条，推到手机：

![设置：早报与提醒](docs/settings-push.png)

手机微信上收到的样子：

<img src="docs/notify-wechat.jpg" width="320" alt="微信收到的提醒">


#### 怎么拿到 Server酱 的 SendKey（微信推送）

不用注册、不用装 App，全程 2 分钟：

1. 手机或电脑打开 **<https://sct.ftqq.com>** → 用**微信扫码登录**
2. 登录后点顶部 **「SendKey」** → 复制那串以 `SCT` 开头的字符
3. 回 Dayline：**设置 → 推送地址 / SendKey** → 粘进去（只粘 `SCT...` 就行，Dayline 会自动补成完整地址）
4. 点底部 **「测试发送」** → 微信里应该立刻收到一条测试消息
5. 收不到？回 Server酱 页面看 **「消息通道」** 有没有绑定微信；再检查手机有没有把它设成免打扰

| 渠道 | 填什么 | 覆盖 |
| --- | --- | --- |
| **微信（Server酱）** | `SCT` 开头的 SendKey | **iPhone + 安卓，不装 App** |
| ntfy | `https://ntfy.sh/你的topic` | 双平台，要装 App |
| 飞书 / 企业微信 | 群机器人 webhook | 双平台 |
| Bark | `https://api.day.app/你的key` | 只有 iPhone |
| 通用 webhook | 任何收 POST 的地址 | 自己接 |

推送内容长这样：

```text
Dayline · 12 月 6 日
12 月 6 日 · 周日 · 共 2 件事

15:00  投递字节跳动 · 后端实习
20:00  刷 LeetCode 每日一题

⚠ 1 条时间冲突待确认
📌 逾期 1 条：整理上周投递记录
```

**到点提醒**——每个事件可以单独开「提前 5 / 15 / 30 / 60 分钟」：

- **电脑**：浏览器通知 + 页面右下角黑卡片（不依赖 Windows 任何通知开关，一定看得见）
- **微信**：可选，受额度限制

两条路一起走，因为 Windows 的系统通知经常被静音、被「专注助手」拦掉：

<table>
<tr>
<td><img src="docs/notify-card.png" width="420" alt="页面内提醒卡片"><br><sub>页面内黑卡片：网页自己画的，一定看得见</sub></td>
<td><img src="docs/notify-toast.png" width="300" alt="Windows 系统通知"><br><sub>系统通知横幅：Windows 原生，可能被静音</sub></td>
</tr>
</table>

如果系统横幅一直不出现，去 Windows 设置里确认这个站点没被关掉：

<img src="docs/notify-settings.png" width="480" alt="Windows 通知设置">

**提示音**——两声柔和短音，用 WebAudio 现场合成，不加载任何音频文件：

[▶ 试听 soft-chime.wav](docs/sounds/soft-chime.wav)

设置里可以关掉；也可以换成自己的音频（见下一节）。

**额度是 Server酱 的限制，不是 Dayline 抠门**：

| 用途 | 条数 |
| --- | --- |
| 早报 | 固定 1 条 |
| 事件提醒 | 剩 4 条，勾几个推几个 |

额度用完当天不再推，第二天自动恢复。23:00–07:00 免打扰；全天事件不单独提醒，交给早报。

#### 设置里每一项到底填什么

| 设置项 | 怎么填 | 不填会怎样 |
| --- | --- | --- |
| **发送时间** | 早报几点发，默认 `08:00` | — |
| **到点提醒发到哪** | `只弹电脑`（默认，不占额度）/ `只发微信` / `两边都要` | 只弹电脑 |
| **允许桌面通知** | 点一下，浏览器弹窗选「允许」 | 页面内黑卡片仍然会弹 |
| **推送地址 / SendKey** | Server酱 的 `SCT...`，或 ntfy / 飞书 / Bark 的地址 | 不推微信，只用电脑通知 |
| **API Key** | 解析模型的 key；本机 Ollama **随便填一个**（比如 `local`） | 规则抽不出时会提示，不联网 |
| **接口地址** | DeepSeek `https://api.deepseek.com/v1`、Kimi `https://api.moonshot.cn/v1`、本机 Ollama `http://127.0.0.1:11434/v1` | 默认 DeepSeek |
| **模型** | 点「测试连接」会把该端点能用的模型列出来（云端和中转站都行），点一个 | 默认 `deepseek-chat` |
| **学习日记位置** | 留空 = 仓库里的 `journal/`；想放进自己的笔记库就填绝对路径 | 落在 `journal/` |
| **界面字号 / 加粗** | 标准 / 大 / 更大 / 特大 + 加粗开关；只影响这台机器 | 标准 |

### 8. 学习日记：跨对话留档

**这是普通日历做不到的一件事。**

你在 DSH 里学了一段，又在 Kimi 里补了两句，今天还跟 ChatGPT 讨论过——它们**全部并进同一个文件**：

```markdown
# 2026-12-08 学习日记

## DSH
W10 D1：rules 表 + 规则引擎。7 条规则入库，三个实验全过，30 passed。
补一句：op 列 CHECK 里漏了 != 和 in，明天补上。

## Kimi
补了 LC27 的第二解法：while 手动前进，同样不需要 else。

## 豆包
看不懂 `_coerce` 为什么对三种 op 返回 None，建议加注释。
```

实际长这样（左边目录能点，直接跳到某个 AI 的段落）：

![四个 AI 写同一天](docs/note-blocks.png)

**按 AI 分块，不是一个时间戳一堆碎块**：

- 一天一个文件（`journal/YYYY-MM-DD.md`），**只追加不覆盖**
- 同一个 AI 的多个会话堆在自己那一块里，不同 AI 各占一块，**互不覆盖**
- 块标题就是 `--source` 的值（DSH / Kimi / 豆包…）
- 每段带时间 + 来源，一周后还分得清哪段是谁写的
- 当天第一次写时，日历上留一条全天「学习日记」当锚点，点 📄 看全文
- 目录可配置（比如放进你自己的学习仓库）

### 9. 笔记 / 统计 / 备份

**笔记**：每件事可以挂一篇 `.md`，日历上显示 📄。点开是**摊开的笔记本**——左边书脊放日期、字数和目录，右边正文按书排版（行宽 62 字、行高 1.85、表格和代码块都带样式）。目录里**点任意一条就跳到对应段落**，长文也不用来回滚。

![学习笔记](docs/note.png)

存的还是普通 markdown 文件，VS Code 里直接改，Dayline 只是给你一个读得舒服的地方：

```bash
node src/cli.ts note --event a94146d8 --file 2026-12-08.md   # 整篇挂上去
node src/cli.ts journal --file 2026-12-08.md                 # 整篇进当天日记
```

> 别只写文件不挂日历——`notes/` 里的东西你不翻就看不见；也别只挂日历不写文件，那样攒不成库。两处都要有。
>
> **合并是 AI 的责任，不是 Dayline 的。** 想让"今天的学习笔记"越写越完整，让 AI 先读一遍当天的文件、自己合并好，再 `journal --file` 整篇写回它自己那一块。Dayline 不会替你调模型重写——那必然丢内容。

**统计**：按周/月看时长。只算有起止时间的事件（全天事件单列），**「计划」和「已完成」分开报**——两个数的差才是你欠下的。

![统计](docs/stats.png)

`47 小时计划 / 22 小时完成` 这种差距比"我这周很忙"诚实得多：忙的是排进去的，完成的是真干了的。

**备份**：

```bash
node src/cli.ts export --out backup.json     # 事件 + 重复规则 + 笔记 + 设置
node src/cli.ts restore --file backup.json --yes
```

备份里**不含推送地址和模型密钥**（它们是凭证）。恢复是整库替换，定位是"回滚"，不是同步。

### 10. 局域网访问（手机先这样看）

默认只绑 `127.0.0.1`，同一 Wi-Fi 下也连不上。想用手机看，`.env` 加：

```
DAYLINE_LAN=1
```

启动窗口会打印局域网地址和 **6 位访问码**。没有码的请求一律 401。

> ⚠️ 这服务没有账号体系，**不要把地址转发到公网**。校园网/公司网常开客户端隔离，手机可能连不上——那是网络限制，不是配置问题。

**手机上看的时候，数据在谁手里？**

只有一份，就在那台电脑上。手机只是个浏览器：

```
手机浏览器 ──HTTP──▶ 电脑上的 Dayline 进程 ──▶ data/dayline.db（同一个文件）
```

- 手机不下载数据库，也不在本地存一份业务数据（页面静态文件会被浏览器缓存，那是缓存的 JS/CSS，不是你的日程）
- 你在电脑上改完，手机刷新就能看到——因为两边读的是同一个文件
- 并发写入由 SQLite 的 WAL 模式管：**多读一写**，写操作串行排队，不会出现两个库各写一半

**热点也能用**：手机开热点 → 电脑连上 → 两台在同一个局域网 → 手机访问打印出来的那个地址。前提是**电脑防火墙放行 5178**（第一次启动 Windows 会弹窗问，选「允许专用网络」）。

> 📱 手机 App（PWA / 原生）排在 v2：现在的「局域网访问」只是让你能临时用手机看一眼，不是正式形态。

---

## 配置

复制 `.env.example` 为 `.env`，启动脚本会自动加载。**大部分东西在网页「设置」里填就行，那边的值优先于 `.env`。**

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `5178` | 服务端口 |
| `DAYLINE_DB` | `./data/dayline.db` | SQLite 文件（WAL，网页和 MCP 可同时读写） |
| `DAYLINE_LLM_BASE_URL` | `https://api.deepseek.com/v1` | 任何 OpenAI 兼容端点 |
| `DAYLINE_LLM_API_KEY` | 空 | 留空 = 不联网，只用规则解析 |
| `DAYLINE_LLM_MODEL` | `deepseek-chat` | 模型名 |
| `DAYLINE_PUSH_URL` | 空 | 早报推送地址 |
| `DAYLINE_PUSH_TIME` | `08:00` | 早报时间 |
| `DAYLINE_NOTES` | `./notes` | 笔记目录 |
| `DAYLINE_JOURNAL` | `./journal` | 日记目录 |
| `DAYLINE_LAN` | 未设置 | 设为 `1` 才允许局域网访问 |

**本机 Ollama 不用填 key**：地址写 `http://localhost:11434/v1`，模型填 `ollama list` 里的名字，点「测试连接」会把本机模型列出来。

> 用 qwen3 这类"思考型"模型做抽取时，Dayline 会自动加 `/no_think`——否则它先输出上千字推理，能拖到两分钟。实测同一任务：**6.6 秒 vs >120 秒**。

## HTTP API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查 + 今天日期 |
| `GET` | `/api/events?from&to` | 按区间读事件 |
| `POST` | `/api/events` | 新增，返回 `created/merged/duplicate/conflict/similar` |
| `PATCH` | `/api/events/:id` | 改标题、时间、备注、完成状态、提醒 |
| `DELETE` | `/api/events/:id` | 删除 |
| `GET` | `/api/search?q=` | 搜标题和备注 |
| `DELETE` | `/api/series/:id` | 停止重复：删未来、留过去 |
| `GET` | `/api/stats?from&to` | 时长统计 |
| `GET` | `/api/pending` | 待定冲突 |
| `POST` | `/api/pending/:id/resolve` | `keep_both` / `replace` / `discard` |
| `POST` | `/api/import/parse` | 对话文本 → 候选（不落库） |
| `POST` | `/api/import/commit` | 候选 → 入库 |
| `GET` | `/api/journal?day=` | 读某天日记 |
| `POST` | `/api/journal` | 追加一段日记 |
| `GET` | `/api/export` / `POST` | 整库导出 / 恢复 |
| `GET` | `/api/summary` | 今天 + 逾期 + 待定数量 |
| `GET` | `/api/push/quota` | 今天还剩几条推送额度 |
| `GET` | `/api/notify/pending` | 网页轮询到点提醒 |
| `GET` / `PUT` | `/api/settings` | 设置（密钥只回传"有没有配"） |
| `POST` | `/api/push/test` · `/api/llm/test` | 测推送 / 测模型 |

## 架构

```text
src/
  shared/        前后端共用纯逻辑（冲突引擎、日期、重复规则、推送渠道识别）
  server/        Hono 单进程：/api + 静态资源 + 调度器 + MCP 工具实现
    conflict 相关全部走 shared/conflict.ts —— 唯一不允许出错的地方
  mcp/stdio.ts   MCP stdio 入口，给桌面客户端
  cli.ts         命令行入口，给 agent 和脚本
  web/           React + Tailwind 的界面
notes/           事件笔记（.md，git 忽略）
journal/         学习日记（.md，git 忽略）
tests/           纯逻辑和接口集成测试
```

**几个刻意的设计选择：**

- **一个写入口**：普通单次新增走 `addEvent` → `classify()`，网页/API/CLI/MCP 行为一致
- **零原生依赖**：SQLite 用 Node 内置 `node:sqlite`，`npm install` 不需要编译器
- **重复日程展开成真实行**：往后写 4 个月，所以冲突检测、打卡、笔记、撤销全都照常工作
- **只对外发两种请求**：你配的模型端点、你配的推送地址。没有别的回调

## 测试

```bash
npm run check     # 类型检查、测试、构建、自检
npm run typecheck
```

[功能验收清单](docs/verification.md) · [架构](docs/architecture.md) · [开发指南](docs/development.md)

## 已知边界

- **规则解析只认显式时间**：`3月5日 15:00`、`下周三 下午三点`、`周五全天`。「大概三点左右」得配模型
- **单机单用户**：没有账号系统
- **早报需要电脑开着**：它是本地进程在推
- **重复日程只预生成 4 个月**，且**系列不支持单独提醒**
- **重复系列只在创建时校验冲突**：之后你手动加的不会回头拦
- **改重复日程只有两种**：改单次，或停掉整条重建
- **搜索只搜事件**，不搜日记正文和笔记内容
- **拖拽只在展开的周视图里**：折叠状态下不能拖，也不能跨周拖
- **macOS 未实测**：源码没有 Windows 专属逻辑（全部 `path.join`，无 PowerShell 调用），但没在 Mac 上跑过
- **时区跟随系统**，没做跨时区换算

## Roadmap

按"你会不会用到"排的，不是按技术难度：

- [ ] 拖拽跨周 / 跨月（需要把拖拽状态提到全局，元素卸载也不中断）
- [ ] 搜索覆盖日记正文和笔记
- [ ] 重复日程的"只提醒这一次"
- [ ] 重复规则其余形态：每两周、每月最后一天、第几个周几、结束日期
- [ ] 编辑整条系列
- [ ] 浏览器插件（网页版 AI 回复下面加「存进日历」）
- [ ] `calendar.ics` 订阅（手机自带日历）
- [ ] MCP 的 HTTP transport
- [ ] PWA 通知（要 HTTPS + 域名）
- [ ] 多设备同步

## 隐私

- 不配模型时，导入全程在本机完成，**不联网**
- 配了模型，对话文本会发给**你自己配置的那个服务**——里面可能有公司名和你的计划。介意就用规则模式，或用本机 Ollama
- 事件在 `data/dayline.db`，笔记在 `notes/`，日记在 `journal/`；后两个和数据库都已在 `.gitignore` 里

## License

[MIT](LICENSE)
