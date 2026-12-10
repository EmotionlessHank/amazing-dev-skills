---
name: review-loop
description: 三方交叉评审加修复的循环。Claude（子代理）、GPT（omc ask codex）各自独立审同一份改动，主循环逐条对照真实代码核实，JEV 对每条意见做独立裁决，三方交叉后只修需求范围内、核实成立的问题，最多 3 轮。按改动规模自由安排子代理。铁律是按任务原文最小化完成，评审意见里超出要求的一律不做。触发词："/review-loop"、"review loop"、"review-loop"、"三方 review"、"和 gpt 和 jev review"、"交叉 review 然后修复"。
---

# review-loop：三方交叉评审，只修范围内的真问题

审查对象默认是当前分支相对主分支的改动（含未提交的工作区）。用户也可以指定 PR、commit range 或文件。

轮次、`origin` 标签与 3 轮上限沿用插件根目录的 `references/review-convergence.md`，本技能只引用不复制。阻塞的口径也照它：`origin: introduced` 且 Critical 或 Major。

## 0. 两条铁律

1. **范围以任务原文为准。** 动手前先按 `in-your-own-words` 的格式把要求复述一遍（目标、逐条范围带出处、不在范围、验收、假设）。评审意见再有道理，只要在任务原文里指不出对应的那句话，就只报告不修。审稿人的清单不等于任务范围。
2. **最小化。** 能用更少改动满足同一条要求，就采纳更小的方案；修复不顺手重构、不顺手加测试以外的东西。不得不做的连带改动记进决策表，交付时点名，之后开 PR 的人照项目惯例写成一句 `Also changes X, because Y.`。

## 1. 定规模，安排子代理

按改动规模和风险现判，记进本轮记录。子代理模型按全局 `subagent_model_routing`：评审一律 sonnet，机械活 haiku，不传 opus。

| 规模 | 判据 | Claude 侧 | GPT | JEV |
| --- | --- | --- | --- | --- |
| 小 | 不超过 3 个文件、约 50 行，不碰敏感路径 | 1 个 `oh-my-claudecode:code-reviewer` | 1 次 | 每条 finding 一题 |
| 中 | 4 到 10 个文件，或跨模块 | 2 个并行：一个查正确性，一个查范围与最小化 | 1 次 | 同上 |
| 大或敏感 | 更大，或碰鉴权、密钥、支付、CI、部署配置 | 再加 `oh-my-claudecode:security-reviewer` | 1 次 | 同上 |

敏感路径一律至少按中处理。核实需要跑命令、读大量文件时，可以再派 `Explore` 或 haiku 子代理取证，结论由主循环自己下。

## 2. 准备一轮

1. 定 review 目录。按项目惯例：Revium 是对应 workspace 的 `progress/<任务>/review/`，其他项目放 `.omc/review-loop/<slug>/`。
2. 在被审仓库根目录跑 `bash <本技能目录>/scripts/snapshot.sh <review 目录> <N> <对比基准>`。第 1 轮的对比基准是主分支（如 `origin/master`），第 2 轮起是上一轮的快照 sha，即 `<review 目录>/r<N-1>.sha` 里的值。脚本做四件事：
   - 用临时 index 拍快照 commit，未跟踪且未被 `.gitignore` 忽略的新文件也包进去（`git diff` 和 `git stash create` 都看不到未跟踪文件），不碰工作区和真实 index。被忽略的文件不进快照，如果改动里确实有这类文件，要在 brief 里单独点名；
   - 把快照写成 ref 防止被 gc 回收，sha 落盘到 `rN.sha`，ref 全名落盘到 `rN.ref`；
   - 出 `rN.diff` 和 `rN-files.txt`；
   - 拼外发包 `rN-outbound.patch`（diff 加被改文件全文），用插件的 `check-review-patch.sh` 扫。
   退出码 0 才能继续。3 是扫描命中：逐条人工核实，真凭据一律不外发，停下报告；2 是扫描脚本缺失、报错或 git 环境错误：不外发，停下报告；1 是参数错误（对比基准是远端分支时先 fetch）；4 是增量为空，没有可审的内容，循环直接结束。非 0 退出时脚本已删掉本轮的 ref、rN.sha、rN.ref 和外发包，rN.diff 留着供人工核对命中行。
3. 外发授权。先说清扫描管什么、不管什么：第 2 步扫 diff 和被改文件全文，第 5 步扫 brief 和 brief 额外点名的文件，两步合起来保证主循环交出去的东西里没有凭据；它管不住评审方自己去读别的文件。`omc ask codex` 在这条通路上是 `danger-full-access`，能读本机任何文件，brief 里写「只读这些文件」只是约束，不是边界。按 HANK 2026-12-09 的决定，codex 是公司订阅模型，在这个前提下扫描通过就不用再问授权。被审仓库里有 `.env`、`.dev.vars` 这类本地密钥文件、或者改动本身涉及鉴权和密钥时，按大或敏感规模处理，外发前先问用户。公司订阅之外的模型每次都要用户明确授权。
4. 写 `review/brief-rN.md`，各方共用同一份。只放事实，不放主循环的倾向：
   - 任务原文要求，逐条，带出处
   - 明确不在范围的事项
   - 已核实的事实（机制、环境、实测结果）
   - 审查维度：正确性 bug、超范围、遗漏、更小的改法、项目约定（AGENTS.md 等）
   - 评审方能读的文件：只限 `rN-files.txt` 里的文件和 brief 点名的文件，写明不要读别的。点名的文件要一并交给第 5 步扫描
   - 输出格式：id、file:line、严重度（Critical/Major/Minor/Nit）、类别（bug/scope/minimality/convention）、一句话结论、失败场景或证据、建议修法；没有就写 "no findings"；"Do not modify any files"。`origin` 不让评审方填，由主循环在第 4 步核实时按 `review-convergence.md` 第 4 节标
   - 第 2 轮起加上一轮的决策表，要求只审增量、不重复已关闭的条目
5. 扫 brief：`bash <本技能目录>/scripts/snapshot.sh --scan-files <review 目录> <N> <brief 路径> [brief 点名的其他文件...]`，退出码含义同第 2 步，0 才能发出评审。brief 改过就重扫。

## 3. 并行评审

同一条回复里同时发出：

- Claude 子代理：`run_in_background: true`，prompt 只写「读 brief 并照做，读 diff 和被改文件全文，逐条对照真实代码，不改文件」。
- GPT：单独一行 `omc ask codex "Read the review brief at <brief 绝对路径> and follow it exactly. ... Do not modify any files."`，后台跑。整条命令不能加 `cd &&`、管道、重定向、`$(...)`。产物路径以命令 stdout 打印的为准（cwd 在仓库里时会落到仓库的 `.omc/artifacts/ask/`），复制到 `review/gpt-rN.md`。产物后面跟着几千行执行日志，结论在开头的 Raw output 段，到 `OpenAI Codex v` 那一行为止；先 Grep 出那一行的行号，再用 Read 只读到那里，不要按固定行数截。

等两路都回来再汇总，不预判结果。某一路失败或超时，如实记「GPT 缺失」或「Claude 缺失」和原因，不拿另一路顶替。

## 4. 交叉核实

1. 合并两路 finding，同一问题去重，记下谁提的、各自定的严重度。
2. 主循环逐条对照真实代码核实，独家断言优先核（更可能是真发现，也更可能是幻觉）。核实结论只有三种：成立、不成立、不在范围。严重度不同时按代码事实定，不取最高。同时按 `review-convergence.md` 第 4 节给每条标 `origin`。
3. JEV 裁决：把所有 finding 写进一个请求，每条一道 choice 题。`state` 放任务原文要求、不在范围清单和该条 finding 的事实（含主循环核实到的代码证据），题面中性，不写倾向。选项固定四个：
   - `fix`：成立且在任务范围内，应修
   - `report_only`：成立但超出任务范围，只报告
   - `reject`：不成立或证据不足
   - `smaller_change`：要求本身成立，但应换成更小的改法
   上面四个选项只适合「原代码就有的问题、要不要动」。finding 针对的是本次改动自己加的行时（注释写错、前缀匹配过宽、签名改窄引出的报错），`report_only` 和 `reject` 的含义会变（2026-12-10 首跑，任务 GWM 22088021：JEV 对「我们自己引入的 TS 报错」投了 0.72 的 report_only）。这类 finding 改成具体方案多选一：把「保留现状」「建议的修法」「更小的修法」写成选项，每项写清后果。选项 key 带上归属，写成 `keep__…`、`fix__…`、`smaller__…`；JEV 选中 `keep__` 记为 `reject`，`fix__` 记为 `fix`，`smaller__` 记为 `smaller_change`，决策表里同时写原选项。
   用 `scripts/jev-ask.sh <review 目录> jev-rN <request.json>` 提交，密钥取环境变量 `TYPESAFE_API_KEY`，不打印。请求和回答原文自动存档。先 `--dry` 校验形状。失败按退出码处理：
   - 3（没有密钥）：停下报告，不能把三方悄悄降成两方。
   - 2（名字被占用）或 4（请求失败）：换一个名字重试一次。仍然失败就记「JEV 缺失」和原因，本轮按两方继续，交付时第一句就点明降级。
   - 1（请求形状错误）：修好请求再提交。
   - 5（请求没过敏感扫描，没有发送）：逐条核实命中，把真凭据从请求里拿掉再提交；扫描脚本缺失或报错时停下报告。
4. 定结论，写进 `review/decision-rN.md` 的决策表：编号、内容、Claude、GPT、主循环核实、JEV 选项与概率、最终处理、依据。规则：
   按下面的顺序判，命中第一条就停：
   1. 主循环有实测或代码证据证明它不成立（例如去掉那处改动、重跑结果就坏了）：`reject`，JEV 的票只作记录。证据要写进依据列。
   2. 第一次问 JEV 的回答明显是读错了选项，而不是真有分歧：补事实或换成具体方案题，再问一次，两次都存档。
   3. 巨大分歧，打断用户：主循环只有推断、没有证据，而 JEV 对相反的选项不低于 0.7；或者任何一方认为要做的事超出任务原文。用 AskUserQuestion 列出选项，推荐项排第一。
   4. JEV 最高项与次高项概率差小于 0.2 算弱信号：有代码证据就跟证据，没有就选改动更小的一项，记「弱信号」。
   5. 其他情况跟 JEV 的最高项，自动执行，不再征求同意。

## 5. 修复

- 只修最终处理为 `fix` 或 `smaller_change` 的条目，每处改动在决策表里能指回对应编号。
- 修完跑项目自己的测试和 lint（命令带 worker 与堆上限），行为类修复要重新实测，不只看 diff。
- 不在本技能里 commit、push 或开 PR，那些按项目自己的流程走、需要用户确认的照旧确认。

## 6. 收敛

- 本轮没有需要修的条目：循环结束，不开下一轮。
- 有修复：开下一轮，第 2 节第 2 步的对比基准传上一轮 `r<N-1>.sha` 里的 sha，得到的 `rN.diff` 就是增量。只审增量，加上核对上一轮条目是否闭环。上一轮就能看到却没提的，这一轮不补提，Critical 除外。
- 第 3 轮仍有阻塞项：不再修，记 `CONVERGENCE_BLOCKED`，停下报告剩余条目、每轮新增与关闭数、判断是方案问题还是实现问题。用户显式放宽才开第 4 轮。

## 7. 交付

收尾清理：对每轮跑 `git update-ref -d "$(cat <review 目录>/rN.ref)"` 删 ref；`rN-outbound.patch` 和 `rN-extra.patch` 含被改文件全文，删掉，`rN.diff` 和决策表留作记录。

先给结论：跑了几轮、修了哪几条、验证结果。再按编号给决策表摘要（每条一行：内容、三方意见、处理）。超范围只报告的条目单独列，交给需求方决定。决策表和原始产出的绝对路径附在最后。
