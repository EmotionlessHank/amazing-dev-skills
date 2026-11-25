# 安装与验证 / Installation and verification

此目录是个人技能库的权威源。将整个 `grill-me` 目录复制到以下两个用户级目录，保留 `SKILL.md`、`README.md` 和 `agents/openai.yaml`：

- Codex：`~/.codex/skills/grill-me/`
- Claude Code：`~/.claude/skills/grill-me/`

安装后在新的 Codex 或 Claude Code 会话中输入 `/grill-me`。首轮应只显示一个结构化决策，提供 2 到 3 个互斥选项，推荐选项在第一位。选择任意选项后，下一轮才会出现。

This directory is the source of truth for the personal skill library. Copy the complete `grill-me` directory to the Codex and Claude Code user-level skill roots. In a new session, `/grill-me` must present one structured decision with 2 to 3 mutually exclusive choices and place the recommendation first.
