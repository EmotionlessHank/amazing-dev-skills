# Review 收敛规范 / Review convergence

feat（计划评审）、autopilot（代码评审）、review（独立 code review）共用这一份定义，三处只引用不复制。路径从各自 `SKILL.md` 的绝对路径解析插件根目录后拼 `references/review-convergence.md`。

来源：Anthropic, *How the Claude Code team does code review*（Addy Osmani、Morgan Westlee Lunt、Qing Wang，2026-10-15），https://claude.dev/blog/solving-code-review-at-anthropic/ 。他们对反复被标的问题做 git blame，约 59% 是 reviewer 第一轮就看得到的代码；加上限和增量复审后，一轮通过率 65% → 78%，5 轮以上 8.9% → 1.5%，平均轮次 2.08 → 1.32。优先级原文：先抓真 bug，其次减轮次。

## 1. 轮次

一轮 = 一次独立评审 + 作者对其 finding 的一次处理。REV 文件的 `v1`/`v2`/`v3` 就是轮次号，复审一律新开版本，不覆盖旧版。

## 2. 第 1 轮：一次审全

- 全量审查本次改动，不留到下一轮"再看看"。
- 按 bug 类别报告：同一类问题写一条，列出全部出现位置，让作者一次修完，而不是逐行挤牙膏。
- 每条 finding 必须有处理结果：修掉，或写明理由后关闭。没有第三种状态。

## 3. 第 2 轮起：只审增量

- 评审范围是 `<上一轮评审时的 sha>..HEAD` 的 diff，外加核对上一轮每条 finding 是否已闭环。
- 读上一轮 REV 去重：已经提过的不再提（no repeats）。
- 上一轮就能看到却没提的问题，这一轮不补提，除非是 Critical。

## 4. 代码 finding 的 origin 标签

只适用于代码评审（计划评审没有 blame 可言）。每条代码 finding 带 `origin: introduced | pre-existing`：

```bash
base=$(git merge-base "$REV" origin/main)          # REV 是被审的 head：分支、PR head 或 range 终点；主分支名按仓库实际
[ -n "$base" ] || { echo "WARN: no merge-base, origin unknown"; }
c=$(git blame -w -M -C -L <line>,<line> --porcelain "$REV" -- <file> | head -1 | cut -d' ' -f1)
git merge-base --is-ancestor "$c" "$base"; rc=$?
# rc=0 → pre-existing；rc=1 → introduced；其它（未提交行 000…0、base 为空等）→ introduced 并在报告里注明 origin 未能判定
```

`-w -M -C` 让纯格式化、搬移过的旧代码仍归到原 commit，否则一次重构就会把旧问题染成 introduced（已在临时仓库实测：只改缩进的旧行，不带 `-w` 判成 introduced，带了判 pre-existing；跨文件搬走的整段函数带 `-C` 判 pre-existing）。已知边界：`-C` 默认要求搬移块至少约 40 个字母数字字符，更短的搬移块会落到 introduced。这是偏严的方向，不要为它调低阈值（`-C10` 会把新写的短行误认成旧代码，让真问题漏过阻塞），评审时若能指出该行是纯搬移，附证据手动改记 pre-existing。

- 阻塞 = `origin: introduced` 且严重度为 Critical 或 Major（与 autopilot Class A 同口径）。introduced 的 Minor/Low 照常报告、可顺手修，但不阻塞、不计入"还没过"，否则一条低级 nit 就能把循环拖到上限（小 case 实测时第 2 轮把一条 Low 判成了阻塞，故补这条）。
- `pre-existing` 一律不阻塞本次循环，进 backlog（autopilot 写 `enh-todo-additions.md`，review 写进报告的「存量问题」节）。Critical 级 pre-existing 照常报告给人，由人决定是否另开任务，不拉进本轮修复。
- 删除行、新文件、无法判定的情形记 `introduced`。

## 5. 上限：3 轮

- 第 3 轮评审（v3）发现的阻塞项**不再修**，直接停：状态记为 `CONVERGENCE_BLOCKED`，暂停并报告给人：剩余 finding、每轮新增与关闭数、判断是方案问题还是实现问题。下一步是回到方案层（DD / 设计）重想，不是开第 4 轮。哪怕剩下的只是一条小问题也一样，要不要破例由人决定。
- 计划评审（feat Phase 5）同样 3 轮：第 3 轮仍未收敛，把分歧点作为一个决策组交给用户 grill，不再自己改 DD。
- 用户可以显式放宽某一次的上限，放宽要写进 INDEX.md，不能默认沿用。
- 这个上限只管评审与修复循环，不管单个测试或类型错误的修复重试（那是另一个计数器，见 autopilot §3.2）。它优先于任何"失败就继续迭代"的通用指令。

## 6. 人审（可选提示，不是门禁）

2026-11-18 起本节只作提示：按风险等级建议谁读 diff、重点看哪里，但不阻塞开 PR、交付或验收，也不要求勾「已读」。下面的分级用来写建议。

- 风险等级沿用 feat Phase 1 的小、中、大，写进 DD §1 和 `INDEX.md`；没走 feat 的（独立 `/autopilot`、ENH、BUG、独立 review）按 review Step 1 的口径现判并同样记下。不另造分类器。
- 小：自动评审与安全检查全绿即可，不需要人审。前提是改动没碰敏感路径（鉴权、密钥、支付、CI workflow、部署配置）；碰了就至少按中处理。
- 中：一人。大：两人。指挥 agent 写这份改动的人算其中一个必需 reviewer，要读 diff，不能只看测试全绿。所以中是指挥者本人，大是指挥者加一位同事。
- 人审绑定到具体 commit：读完 diff 之后又推了修复 commit，新增部分要再读一遍。
- 这条只约束本人工作流的交付摘要，不写进团队 PR 正文，也不替团队定政策。

## 7. 记录

INDEX.md（或 review 报告头部）记 `rounds_to_pass`、每轮 `new / closed / pre-existing` 计数，以及是否触发 `CONVERGENCE_BLOCKED`。
