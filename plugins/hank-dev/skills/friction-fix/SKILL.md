---
name: friction-fix
description: 处理 friction-log 归档里的一条摩擦：重新核实事实，按 Claude Code 最新版本的官方文档和业界实践找机制层或工程层的解法，由模型与 JEV 各自独立作答、交叉决策，没有巨大分歧就自动落地、验证并回写归档。触发词：「/friction-fix」「解决这个摩擦」「修这个摩擦」「处理 FR-xxx」。
---

# friction-fix：用机制或工程解决一个摩擦

输入：归档里的一条摩擦记录。输出：已落地并验证的修复，加一段写回记录的处理日志。原则是把摩擦消灭在机制层，不靠模型或人的自觉；规则文字只做补充。

归档位置：`/Users/hang/Library/Mobile Documents/iCloud~md~obsidian/Documents/Obsidian/05_资产库/friction/`（索引 `README.md`，记录 `fr-NNN-*.md`，证据 `evidence/fr-NNN/`）。记录格式见 `/Users/hang/.claude/skills/friction-log/TEMPLATE.md`。

## 0. 铁律

1. 事实先于方案。现象和机制都要自己重新核实，不信记录里写的「未核实」项，也不凭训练数据判断 Claude Code 的行为。
2. 版本和文档是依据。结论必须基于本机 `claude --version` 对应的最新官方文档、changelog 和 issue，带 URL 和版本号。
3. 每个选择都走第 3 节的交叉决策，不自己拍板；决策原文存档。
4. 自动执行有边界：只动本机用户级的东西（`/Users/hang/.claude/**`、用户级技能、Obsidian、harness）。碰项目仓库、远端、对外发布、花钱、删用户数据、关 CI 或钩子，一律停手问用户，不进交叉决策。
5. 可回滚。改任何配置前先备份，处理记录里写回滚办法。不 commit，不 push，除非用户另说。
6. 写和审分开：落地之后由独立子代理（`oh-my-claudecode:verifier`）验收，不自己批准自己。
7. 项目规则优先：动某个项目之前先读它的 `CLAUDE.md` 或 `AGENTS.md`。

## 1. 选定并复核

1. 参数是编号就读那条；没有参数，读索引里最新的 `open`；没有 `open` 就告诉用户并结束。把状态改成 `fixing`。
2. 复现。能复现就复现一次，输出存 `evidence/fr-NNN/`；复现不了，写明条件，不硬修。
3. 把记录第 2 节「机制」逐条对着源码和配置核一遍，纠正过时或错误的部分，写进处理记录。

## 2. 调研最新做法

1. 版本：`claude --version`，对照 `https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md` 看最近的变更。
2. 官方文档先行：hooks、settings、permissions、memory、skills 的当前页面（`https://code.claude.com/docs/en/`）。需要时派 `claude-code-guide` 子代理，要求它带 URL 引文并标出核实不了的项。新事件、新字段经常比训练数据新，别想当然说「做不到」。
3. 上游状态：搜 `anthropics/claude-code` 的 issue。上游已修，升级即可；上游未修但有 open issue，本地方案走 `watching`，并写明「上游修复后移除」的条件。
4. 业界实践与信源审计（沿用全局规则）：一手（官方文档、仓库、issue）与权威来源优先；社区博客降权；镜像站不算独立信源；GitHub 项目先打 `gh api` 看 archived、`pushed_at`、贡献者。不引入个人未验证的小仓库做依赖。
5. 解法层级，从高到低，能用高的就不用低的：
   a. 消除成因：升级版本、改配置项、换工具。
   b. 机制强制：hook（含 MessageDisplay、PreToolUse、Stop 等事件）、permissions、settings、MCP。
   c. 工程手段：脚本、定时任务、校验、模板。
   d. 规则文字：CLAUDE.md 一行、技能说明。只作补充，因为官方文档明确它是上下文而非强制。写规则要极小，遵循全局 `authoring_principle`。
6. 列 2 到 4 个候选方案，每个写：做法、层级、改动的文件、成本、可逆性、副作用。

## 3. 交叉决策（模型加 JEV）

沿用 `goal-to-prod` 的协议，细节如下。

1. 写一道选项互斥、措辞中性的 Choice 题。题面只放事实，不放倾向，也不给某个选项添加优点形容词。JEV 只读文字，看不到代码，事实要写全：现象、已核实的机制、版本、上游状态、各候选的成本和可逆性。
2. 两方各自独立作答，互相看不到答案：
   a. JEV：写 `request.json`（`model: jev-latest`，`state` 是对象，`questions` 里放 choice，每个选项在 `criteria` 里写成字符串），用 `/Users/hang/.claude/skills/friction-fix/jev-ask.sh <evidence/fr-NNN 目录> <前缀> <request.json>` 提交，请求和回答原文自动存档。密钥取自环境变量 `TYPESAFE_API_KEY`，不打印。需要时可另加 Noul 题（比如「现有绕过方案是否应保留」），但脚本只接受 choice，Noul 题用 `typesafe:typesafe-ai` 文档里的 HTTP 接口直接调。
   b. 模型：另起全新上下文的子代理（`oh-my-claudecode:critic` 或 `Plan`），只给它题和事实，不给主流程的倾向，也不给 JEV 的答案，要求它选一项并写理由。
3. 合并：
   a. 两方一致，采用。
   b. 不一致，先补事实（读代码、查文档、跑实测），写进题面，换新名字（`c2`）重问两方；旧记录保留。
   c. 补事实后仍不一致，或一方失败，选更可逆、影响面更小的那个，记「分歧，选 X，因为更可逆」。
   d. JEV 最高项与次高项概率差小于 0.2 算弱信号：模型有明确理由就跟模型，没有就选更可逆的，如实记「弱信号」，不能写成「JEV 放行」。
4. 巨大分歧才打断用户。判据：补事实重问之后，JEV 对某项的概率不低于 0.7，而模型选了另一项；或任何一方指出该方案不可逆、对外可见、越过第 0 节第 4 条的边界。此时用 `AskUserQuestion` 列出各方案，推荐项排第一并标「（推荐）」，并附 JEV 概率和模型理由。除此之外自动执行，不再征求同意。
5. 不为拿到想要的答案反复重问，重问只在事实变了之后。

## 4. 落地

1. 备份将被改的文件到 scratchpad 或旁路目录，记录路径。
2. 先写、先测、再接线：脚本或配置先单独验证，再注册进 `settings.json` 一类入口。hook 一律「失败放行」：出错时不阻断正常使用。
3. 改 JSON 配置后立刻用解析器检查合法性。
4. 改动最小：只加解决摩擦所需的部分，不顺手重构。
5. 说明生效条件，比如新 hook 要新会话才加载。

## 5. 验证

1. 先自验：跑记录第 5 节的验收办法，能自动判定的不交给人。拿到真实命令输出才算数。
2. 再让独立 `verifier` 子代理复核：给它记录、改动清单和验收办法，让它独立重跑并找漏洞。有 Critical 或 Major 就回到第 4 节修，再验。
3. 只有真依赖人的部分（要在真实交互界面里点击悬停、跨设备）才留给用户，并把步骤写清楚。

## 6. 归档回写

1. 在记录第 6 节追加一段：日期、候选方案与决策表（编号、题目、JEV 答案和概率、模型答案和理由、采用结论、依据）、实际改动文件（绝对路径）、备份与回滚办法、验证结果、遗留项。
2. 状态：验证通过为 `resolved`，绕过上游 bug 为 `watching`（写明移除条件），决定不修为 `wontfix`；`fix_ref` 填改动入口。
3. 更新索引 `README.md` 对应行。
4. 如果该修法跨项目可复用，主动提议抽成 harness 放进 `05_资产库/harness/`，不等用户开口；新技能产出则按全局规则询问是否同步到 `/Users/hang/work/amazing-dev-skills`。

## 7. 回报

先给结论：修了什么、在哪一层、验证结果。再给编号分层的关键依据：采用的方案和为什么、JEV 与模型各选了什么、哪些要用户自己验收、怎么回滚。需要用户决策时只走 `AskUserQuestion`。文中禁用破折号。
