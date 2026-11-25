---
name: browser-goal-run
description: 目标驱动的真实浏览器操作与探索式验收，自带计时、标签页清理和证据归档。给一个自然语言目标，在用户自己的 Chrome 里完成并留下可复查的记录。两种引擎：jev-ultrafast Agent（一个目标，模型选操作和元素编号，适合在用户自己的开发项目里做探索式验收），或 browser-harness 脚本（适合已登录站点的比价、取数、官方页面核查）。触发词：用 jev 操控浏览器、浏览器跑一遍、探索式验收、网页比价取数、搜集效率计时、browser goal run、/browser-goal-run。确定性的回归测试用 revium-browser-test，能直接 HTTP 取到的内容用 curl，不开浏览器。
---

# browser-goal-run

把"给一个目标，在真实浏览器里做完并说清楚做得怎么样"做成可复现的流程。它不替代 `revium-browser-test`：那个技能负责确定性回归测试（Playwright 探针、截图、通过或失败报告、生产环境只读拦截）。这里负责目标驱动的操作、探索式验收，以及每一步花了多久。

## 先选引擎

| 场景 | 引擎 | 看哪份参考 |
| --- | --- | --- |
| 在你自己的开发项目里，用一句话目标做探索式验收，不想写选择器 | A. jev-ultrafast Agent | `references/engine-jev.md` |
| 比价、取数、核查官方页面，常常需要你已登录的会话，页面结构每站不同 | B. browser-harness 脚本 | `references/engine-harness.md` |

引擎 A 要付费调用 TypeSafe 和文本模型，引擎 B 不用。拿不准就先用 B 读一页，需要反复跑同一个目标再上 A。

## 流程

1. **写下目标和验收口径。** 成功长什么样，用哪个独立手段核对（读最终页面的值、查接口、看数据库）。引擎说"完成"不算数。引擎 A 的 `DONE` 也一样。
2. **预检。** 运行 `browser-harness --doctor`。Chrome 没授权远程调试时，让用户在 `chrome://inspect/#remote-debugging` 勾选，这一步只能人来做。macOS 弹出授权窗口时运行 `browser-harness mac-approve`。
3. **先小后大。** 先在一个页面上跑通，再批量。批量前把就绪判断条件写对（见 `references/pitfalls.md` 第 1 条）。
4. **每一步计时。** 用 `scripts/prelude.py` 里的 `step("标签", ...)`，写入 `timing.jsonl`。开始页面搜索到结束的总时长，以及每次搜索的分段，都要有。
5. **标签页卫生。** 只关自己开的标签页，用 `scripts/run.sh` 运行，脚本以 `finally` 收尾，超时用 SIGINT，永远不要 `kill -9`。用户提醒过：用过的标签页要及时清理。
6. **遇到登录、验证码、人机挑战就停手。** 告诉用户哪个页面需要他处理，等他说好了再继续。不伪造指纹，不绕过 Cloudflare 一类的挑战。读不到的页面如实写"没读到"，不用搜索摘要顶替。
7. **环境分级。** 生产环境默认只读：只读页面和 GET 搜索，不提交表单。需要写入时让用户逐项点名。
8. **归档。** 一次运行一个文件夹，放 `timing.jsonl`、每次读取的页面原文、`report.md`（用 `templates/run-report.md`）。`scripts/timing_report.py` 能从计时日志生成汇总表。
9. **汇报。** 说清三件事：完成了什么，没完成什么，没测什么。数字写明口径（每人还是合计，含税还是不含税，哪天的快照）。

## 红线

- 凭据只放服务端和被 git 忽略的 `.env`，不进脚本，不进输出。
- 测试和 CI 不调用付费接口。引擎 A 只用于人在场的探索式运行。
- 不读也不操作不属于本任务的标签页，`list_tabs` 看到的其他标签标题不要引用。
- 引擎 A 不支持 shadow root、iframe、canvas、文件上传、弹出新标签页、嵌套滚动，遇到这些回退到引擎 B 或 `revium-browser-test`。

## 文件

- `scripts/run.sh`：带超时和标签页清理的运行外壳。
- `scripts/prelude.py`：标签页跟踪、`step` 计时、`open_visible`、`wait_ready`。
- `scripts/jev_run.py`：引擎 A 的运行模板，带计时和独立验证钩子。
- `scripts/timing_report.py`：把 `timing.jsonl` 汇总成 markdown。
- `templates/run-report.md`：运行报告模板。
- `references/pitfalls.md`：实战踩坑，开始批量运行前读一遍。
