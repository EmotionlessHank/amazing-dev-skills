# grill-me

对方案、设计和关键决策进行依赖有序的压力测试。技能只向人询问无法由代码、文档、只读检查或可信研究解决的真实决策。

Stress-tests plans, designs, and key decisions in dependency order. It asks people only about genuine decisions that code, documentation, read-only checks, or credible research cannot resolve.

## 交互流程 / Interaction flow

```mermaid
flowchart TD
  A[识别目标和已知事实] --> B[建立设计树]
  B --> C[查证可验证的事实]
  C --> D{当前 frontier 有真实决策吗}
  D -->|有| E[一个决策组，2 到 3 个互斥选项]
  E --> F[原生点选并记录答案]
  F --> C
  D -->|没有| G[汇总共同理解，等待实施确认]
```

每轮只问一个相关决策组，推荐选项排在第一位。Codex 使用 `request_user_input`，Claude Code 使用 `AskUserQuestion`，两者不可用时退化为一个简短文本问题。

Each round covers one related decision group, with the recommended option first. Codex uses `request_user_input`, Claude Code uses `AskUserQuestion`, and a concise text question is the fallback.

## 使用 / Usage

输入 `/grill-me` 后提供计划、设计或待决策事项。也可在对话中说“grill me”或“压力测试这个方案”。
