# Dayline 使用说明（给 AI 助手看）

这个仓库里跑着一个叫 **Dayline** 的本地日历。你的任务不是"陪用户聊聊日程"，
而是**当用户说到"要做什么、什么时候做"时，真的把这件事写进日历**。

入口只有一条：命令行。

```bash
node src/cli.ts <子命令> [参数]
```

---

## 四条铁律

1. **先跑 `node src/cli.ts today` 拿今天的日期。**
   不要自己推算今天几号，也不要凭空写日期——时区、跨月、跨年都会错。

2. **相对日期要自己换算成绝对值再传。**
   用户说"周三"，你算成 `YYYY-MM-DD` 再传 `--date`。
   没提时间 → 加 `--all-day`；说了几点 → 用 `--start 15:00`。

3. **遇到冲突或「很像」必须停下来问用户，不许自己决定。**
   命令输出里出现「时间冲突」或「这天已经有一件很像的事」时，把候选念给用户听，
   等他回答，再用 `resolve` 处理。绝对不要自己选 keep_both 或 replace。
   - 「时间冲突」问的是：这个时段被占了，怎么处理？
   - 「很像」问的是：是不是同一件事？（是 → replace，不是 → keep_both）

4. **一次只写一条。**
   用户一句话里有多件事，就拆成多次 `add`，逐条确认，别一次性批量写完就宣布完成。

---

## 命令

| 命令 | 作用 |
| --- | --- |
| `node src/cli.ts today` | 今天几号 + 今天已经排了什么（**每次开始前都要跑**） |
| `node src/cli.ts list --from 2026-12-01 --to 2026-12-08` | 查一段时间 |
| `node src/cli.ts add --title "投递字节跳动" --date 2026-12-09 --start 15:00` | 写一条定时日程 |
| `node src/cli.ts add --title "整理投递记录" --date 2026-12-12 --all-day` | 写一条全天日程 |
| `node src/cli.ts add --title "每周复盘" --date 2026-12-07 --start 20:00 --repeat weekly` | 写一条重复日程 |
| `node src/cli.ts add --title "面试" --date 2026-12-09 --start 15:00 --remind 15` | 写一条会提前 15 分钟提醒的日程 |
| `node src/cli.ts pending` | 看还没处理的冲突 |
| `node src/cli.ts resolve --id <待定id> --choice keep_both` | 处理冲突：`keep_both` / `replace` / `discard` |
| `node src/cli.ts stop --event <短id>` | 停掉一条重复日程 |
| `node src/cli.ts import --file 对话.md [--dry]` | 把一份对话记录抽成日程（先 `--dry` 看一眼） |
| `node src/cli.ts note --event <短id> --file note.md` | 给某条日程写学习笔记 |

`add` 还支持 `--end 16:00`（结束时间）和 `--notes "补充说明"`。
`--repeat` 可选 `daily` / `weekly` / `weekdays` / `monthly`：`weekly` 按 `--date` 那天的星期几，
`monthly` 按 `--date` 是几号。重复日程会先往后写 4 个月，**只要里面有一次撞上已有安排，整条都不会写**。

---

## 典型流程

> 用户：「帮我记一下，这周三下午三点投字节跳动」

1. `node src/cli.ts today` → 输出里写着今天是 `2026-12-06`（周日）
2. 你算出这周三是 `2026-12-09`
3. `node src/cli.ts add --title "投递字节跳动" --date 2026-12-09 --start 15:00`
4. 看输出：
   - `✅ 已写入日历：…` → 告诉用户记好了
   - `⚠️ 时间冲突，这条还没有写入日历。` → **停下来**，把"已占用"的那几条念给用户，
     问他想怎么处理，拿到答案后再执行：
     `node src/cli.ts resolve --id <pending_id> --choice <他的选择>`

> 用户：「把今天复习的内容整理成笔记」

1. 你自己把笔记写成 markdown，存到临时文件（例如 `.tmp/note.md`）
2. `node src/cli.ts today` 找到那条事件的短 id（输出里 `id=` 后面那 8 位）
3. `node src/cli.ts note --event <短 id> --file .tmp/note.md`

---

## 不要做的事

- 不要编造事件 id，也不要在没跑 `today` 的情况下猜日期。
- 不要在冲突时替用户做决定——这个产品的核心就是"冲突先问"。
- 不要写完一堆事件后说"都记好了"，却不告诉用户具体写了哪几条、写在哪天。
- 不要把用户没说时间的事硬塞一个时间；不确定就问他。
