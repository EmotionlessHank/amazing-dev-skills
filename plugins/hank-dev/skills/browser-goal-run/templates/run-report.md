# 运行报告：<目标一句话>

日期：<YYYY-MM-DD>。引擎：<A jev-ultrafast Agent / B browser-harness>。环境：<localhost / dev / staging / 生产（只读）>。

## 1. 结论

<PASS / UNVERIFIED / FAIL，一句话说明。>

## 2. 验收口径与独立验证

- 成功的定义：<...>
- 独立验证手段：<查接口 / 读数据库 / 读最终页面的值>
- 验证结果：<命令或查询，输出摘要>

## 3. 计时

- 总耗时：<开始页面操作到结束，单位秒>
- 逐步耗时：见 `timing.jsonl`，汇总用 `python3 scripts/timing_report.py timing.jsonl`
- 均值、中位数、最大、失败数：<...>
- 离群值与原因：<没查明就写没查明>

## 4. 没完成的与没测的

1. <读不到的页面，写页面和原因>
2. <需要人处理的登录、验证码、授权>
3. <没覆盖的场景>

## 5. 证据

- 页面原文：`raw-*.txt`
- 动作历史（引擎 A）：`actions.json`、`summary.json`
- 标签页：运行结束后核对，自己开的已全部关闭。
