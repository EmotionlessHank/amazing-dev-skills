---
name: ego-jev
description: 在 ego lite 里跑多步点击和填表任务，由 Jev 判断每一步该点哪个元素（约 0.4 秒一步），代码负责点击和校验，只有拿不准、可能写入或校验失败的步骤才交回 Claude。适合后台增删改、探索式验收、在搜索结果里挑对应项等每步都要读页面再选目标的流程。触发词："/ego-jev"、"ego-jev"、"用 jev 跑 ego"、"jev 点"、"快速点一遍"。已经写成固定脚本的流程不用它；纯取数用 page.evaluate，不用它。
---

# ego-jev

这个技能把一个浏览器任务拆成一串「目标」，交给 `scripts/run.mjs`，在同一个 ego Node 进程里跑完。每一步的流程是：拍整页快照，抽出可交互元素，发一次 Jev 请求（一个 Choice 从全部候选里选，再加一个 companion Noul 判断「页面上有没有符合的元素」），过门槛就用快照 ref 点下去，然后由代码校验结果。Claude 只写目标、处理被交回的步骤。

实测依据见 `references/benchmark.md`：Jev 每步约 0.4 秒，Claude 每步约 3.2 秒。用工单式措辞写目标时，25 次自动点击里点错 1 次，当时 p=0.65。默认门槛 0.7 是按这一个错例定的，样本只有一个静态文档页，证据偏弱，换到动态后台前要先在目标站点上抽样复测。

## 前置

- 本机装好 ego lite（`ego-browser` CLI），动手前先跑一次 `ego-browser skill`，按它的规则用 TaskSpace。如果工作区有 ego 的使用规则（命令形状、production 只读等），先读那份规则。
- 在沙箱里，整条命令只能是 `ego-browser nodejs -e '<js>'`。长配置写进一个绝对路径的 .mjs 文件，文件里先给 `globalThis.EGO_JEV` 赋值，再 import run.mjs。不要用 heredoc、管道或 `cd &&` 拼命令。
- `<skill-dir>` 指本技能的目录，加载技能时会显示它的绝对路径，下面命令里的 `<skill-dir>` 都换成这个路径。
- TypeSafe key 从 macOS 钥匙串读，条目名是 `typesafe-api-key`。ego 的 Node 进程不继承环境变量，所以不能用 `TYPESAFE_API_KEY`。缺 key 时 run.mjs 会报出需要用户自己跑的一行命令：`! security add-generic-password -s typesafe-api-key -a "$USER" -w`，这条交互式输入，不会进 shell 历史。不要把 key 写进脚本、文件或输出。
- 每一步都会把页面上可交互元素的文字发给 TypeSafe。页面上如果有个人信息或客户数据，动手前先问用户能不能发。

## 写步骤

每一步写一个目标，目标要写「想达成什么」，比如「把任务标成完成」，不要写「点第三个按钮」。目标是给 Jev 判断的，用业务语言写就行，不必照抄按钮上的文字。

```
ego-browser nodejs -e 'globalThis.EGO_JEV={
  name: "todo add task",               // 新 TaskSpace 的名字；续跑时改用 space
  space: null,                          // 续跑时填上一轮打印的 spaceId
  pageUrl: null,                        // 正则；space 里有多个标签页时必填，选中唯一匹配的那页
  url: "https://example.com/tasks",     // 可选，开头先 goto
  out: "/abs/path/run-dir",             // 计时和结果落盘目录，绝对路径
  steps: [
    { goal: "Open the Work list", expect: { text: "Work" } },
    { goal: "Type a new task title", action: "fill", value: "Review PR 64", then_press: "Enter", expect: { text: "Review PR 64" } },
    { goal: "Mark the task Review PR 64 as complete", expect: { gone: "Review PR 64" } }
  ],
  allowWrite: [],                       // 用户逐项点名同意的写入步骤，逐字写它们的 goal
  gate: { exists: 0.7, p: 0.7 },        // 默认值，一般不改
  finish: false                         // 全部做完是否当场关闭 space
}; await import("<skill-dir>/scripts/run.mjs")'
```

- `action` 可以是 `click`（默认）、`fill`、`select`、`press`。`fill`、`select` 的值由 Claude 写在 `value` 里，必填，Jev 只负责找输入框，不生成内容。`press` 的键写在 `key` 里（如 `key: "Enter"`）。`then_press` 只能跟在 `fill`、`select` 后面，值必须是键名。`goal` 必填。配置不对时一步都不跑，直接以 `config_error` 返回。
- `expect` 用来校验：`url`（正则）、`selector`、`text`（页面上出现）、`gone`（页面上消失），`timeout` 是这几项共用的总时长，默认 8 秒。键名写错或值为空会报 `config_error`。能写就写，不写或写成空对象时 `verify` 记为 `none`，这一步只能算「点了」，不能算「做成了」。动作前会先检查一遍 expect：如果写的每一项在动作前就已经成立（URL 本来就匹配、文字本来就在、要消失的文字本来就没有），说明它证明不了这一步做成了，状态记为 `weak` 而不是 `done`，汇总里单独计数，后面的步骤照常跑。expect 要写成「只有做成了才会成立」的条件。
- 写入保护：`click`、`press`，以及带 `then_press` 的 `fill`/`select`，选完目标后会再问 Jev 一次「这一步会不会改动网站存的数据」，多一次请求约 0.3 秒。概率 ≥ 0.3，或名字里带中英文写入词（提交、删除、submit、delete 等），就算写入，记在 `write` 字段。写入步骤只有当它的 `goal` 逐字出现在 `allowWrite` 列表里才会执行，否则以 `write_guard` 交回。`allowWrite` 只放用户逐项点名同意的那几步，不放 Claude 自己判断「应该可以写」的步骤，production 上照样逐项问。旧写法 `write: true` 或 `allowWrite: true` 会直接报 `config_error`。

## 读结果

输出第一行是 `EGO_JEV_RESULT {...}`。只有被交回时才会再打印当前视口的快照；全部做完时不打印，要看就设 `snapshot: true`。走到 Jev 选目标这一步的记录会带 `top`，即 Jev 排出的前 5 个候选及概率；在这之前就停下的（`config_error`、`no_candidates`、Jev 调用失败）没有 `top`。

目标被浮层挡住、点不到时（报 `intercepts pointer events` 等），run.mjs 不会自己改点别的候选，直接以 `action_error` 交回。某一步打开了新标签页时，下一步开始前会以 `page_ambiguous` 交回，用 `pageUrl` 指定要在哪个标签页继续。

每一步的状态是 `done`、`weak` 或 `escalate`。`stopped.reason` 有以下几种：

| reason | 意思 | Claude 怎么办 |
| :- | :- | :- |
| `no_match` | Noul 判断页面上没有能完成目标的元素 | 看快照，可能需要先滚动、展开菜单、换页，或者这个目标本身写错了 |
| `low_confidence` | 候选之间分不开，`top` 里给出前 5 个及各自概率 | 结合快照自己选，用普通 ego 点一下，再从下一步续跑 |
| `write_guard` | 选中的元素看起来会写入 | 确认是该写的才继续；production 先问用户 |
| `verify_failed` | 点了，但 `expect` 没满足 | 看快照判断是页面慢、点错了还是预期写错了，不要直接重跑 |
| `action_error` | ego 动作报错（浮层挡住、元素不唯一等） | 按 ego 的规则处理，比如先关掉横幅，或密码条挡住点击时注入 MutationObserver，再从这一步续跑 |
| `page_ambiguous` | space 里有多个标签页没用 `pageUrl` 指定、`pageUrl` 没唯一命中，或跑到一半多开了标签页 | 按报错里列出的 URL 写 `pageUrl`，不要随手挑一个 |
| `no_candidates` | 快照里没有该类型的元素 | 页面可能没加载完或者在 iframe 里 |
| `jev_error` | TypeSafe 调不通、key 不在钥匙串、返回缺字段 | 看 error 原文，key 问题请用户处理，不要去改页面 |
| `config_error` | 配置写错（缺 goal、fill 缺 value、press 缺 key、未知 action、expect 键名不对、`out` 目录写不了） | 改配置重跑，一步都没执行过 |
| `space_missing` | 续跑时 `space` 已不存在或没有标签页 | 问用户要不要在新 space 里从头来，不要自动新建 |
| `snapshot_format` | 快照里有 ref 但一个都没解析出来 | ego 快照格式可能变了，改 run.mjs 的解析，不是页面问题 |
| `setup_error` | 打开 space、goto 等准备步骤出错 | 看 error 原文 |

处理完被交回的那一步后，用同一个 `space` 把剩下的步骤再交给 run.mjs 继续跑，不要从头重跑已经做完的步骤。

验收类任务的结论不能只看 run.mjs：先做 control 检查（页面确实渲染出了要测的东西），截图要自己打开看过。run.mjs 的 `done` 只代表 expect 通过，不等于功能验收通过。

## 收尾

全部做完后，单独跑一次 `finish({ keep: [] })`，或者在最后一轮设 `finish: true`。被交回给 Claude 时不要 finish。从用户手里接管过来的 space，`finish: true` 不会关掉它，留给用户自己处理。

## 已知限制

- 端到端实测（2026-12-03，MDN）：筛选框输入、点开 flatMap 文档、查兼容性、点登录，4 步全部完成，每步 0.6 到 3.8 秒，其中 Jev 每步 0.34 到 0.56 秒。
- 目标是「登录」时，Jev 会去点 Log in。门槛管的是「点得对不对」，不管「该不该点」。会跳到登录、MFA 页面的步骤，Claude 不要写进 steps，遇到了按 ego 规则 `handOff()`。
- 只测过一个静态文档页。动态应用、iframe 内的元素、canvas 都没测过；canvas 没有 ref，这个技能不适用。
- 只有 `fill`/`select`、没有 `then_press` 的步骤不做写入判断。会自动保存的编辑器、后台表单，输入本身就是写入，这类页面不要交给它填。
- 计时和结果落在 `out` 目录（权限 700），里面有页面元素名，用完按需清理。
- 写入判断靠元素描述。2026-12-03 实测，MDN 反馈区的 "No" 按钮在描述里缺少所属分组时只得 0.25，被当成非写入点了下去；补上分组名（"Was this page helpful to you?"）后升到 0.68。run.mjs 现在会带上最近的具名分组，但只有一个短词、页面结构又扁平的按钮仍可能被低估，碰到投票、评分、点赞这类按钮就别交给它自动点。
- 同名元素（比如两个 "Instance properties"）是主要的出错来源。目标里写清楚范围（「侧栏里 Array 的」）能明显提高命中率。
- 候选超过 250 个时会分块：先在每块里各选一个，再在胜出者之间复选，多一次请求，约多 0.4 秒。分块时 `top` 只剩各块的胜出者。
