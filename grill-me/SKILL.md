---
name: grill-me
description: 对方案、设计或决策进行逐层压力测试。每轮只提出一个可验证后仍存在的决策组，并在 Codex 或 Claude 中优先使用原生交互式点选。用户说“grill me”“压力测试方案”“帮我拷打这个设计”时使用。
disable-model-invocation: true
version: 2.0.0
---

# Grill Me

对一个计划、设计或决策进行有序的压力测试，直到所有真实的决策分支都已收敛，并与用户达成共同理解。

Stress-test a plan, design, or decision in dependency order until every genuine decision branch converges and shared understanding is reached.

## 交互契约 / Interaction contract

1. 先建立设计树。先决条件未解决的下游问题不得提前提问。
2. 事实由 agent 负责查证。能通过代码、文档、只读环境检查或可信研究确定的内容，不得问用户。
3. 每轮只处理一个互相关联的决策组。不要一次抛出问卷，也不要同时追问互相依赖的问题。
4. 每个决策组提供 2 到 3 个互斥选项。推荐选项必须排在第一位，并附上一句理由。
5. 用户的选择或自由文本回答会更新设计树。立即记录已对齐的结论，再进入下一个已解锁的决策组。
6. 所有分支收敛前不得开始实现。若用户要求实施，先输出已对齐决策和仍待确认项，取得明确确认后再编码。

## 原生点选交互 / Native selection UI

- Codex：当前表面可用时，调用 `request_user_input`，每次只发送一个结构化问题。选项必须互斥，推荐项置顶。
- Claude Code：当前表面可用时，调用 `AskUserQuestion`，每次只发送一个结构化问题。选项必须互斥，推荐项置顶。
- 原生交互不可用时：只问一个简短的纯文本问题，列出 2 到 3 个选项并等待回复。
- 只有已连接 tmux 的 OMX CLI 运行时可使用 `omx question`。不要为了提问在其他表面启动 tmux。

## 每轮执行 / Round procedure

1. 列出当前已解决的前提与可提问的 frontier。
2. 先自行完成所有低风险的事实核查。
3. 从 frontier 选择影响最大的一个决策组。
4. 给出推荐项、选项和简短影响说明，然后等待用户答复。
5. 记录答案，重新计算 frontier。若答案引入新分支，按依赖顺序继续。

## 完成条件 / Completion

当 frontier 为空时，简要汇总：目标、已对齐决策、被排除的方案、仍存在的风险和实现前确认门。除非用户明确确认，结束于共同理解，不开始实现。
