# 引擎 A：jev-ultrafast Agent

适合：在用户自己的开发项目里，给一句话目标，让 Agent 在真实 Chrome 里完成，用来做探索式验收。它不写选择器。每一步读页面，生成带编号的元素表，一次 TypeSafe 请求同时选出操作（CLICK、TYPE_TEXT、SELECT、SCROLL_UP、SCROLL_DOWN、WAIT、DONE、BLOCKED）和对应元素编号，只有操作是 TYPE_TEXT 时才调用小模型生成文字。

## 前置

1. jev-ultrafast 仓库在本机，默认 `/Users/hang/AI/jev-ultrafast`，用环境变量 `JEV_ULTRAFAST_DIR` 覆盖。
2. 该目录下有 `.env`，从 `.env.example` 复制，填 `TYPESAFE_API_KEY` 和 `TEXT_MODEL_API_KEY`。`.env` 必须被 git 忽略，不要打印。第一次使用时检查它存在，不存在就让用户去填。
3. Chrome 已授权远程调试，`browser-harness --doctor` 通过。

## 在别的项目里运行

不用把 jev-ultrafast 装进那个项目，用 `--project` 指向它：

```bash
J=${JEV_ULTRAFAST_DIR:-/Users/hang/AI/jev-ultrafast}
uv run --project "$J" --env-file "$J/.env" python <skill>/scripts/jev_run.py \
  --url http://localhost:3000 \
  --goal 'Sign up with a new email address and reach the dashboard' \
  --out <项目>/browser-runs/signup-1 \
  --verify-cmd './scripts/check_signup.sh'
```

`--goal` 可重复，按顺序执行。输出：`summary.json`（结果、总耗时、动作数、独立验证结果）、`ticks.jsonl`（每个决策周期的耗时）、`actions.json`（动作历史）。

## 写目标的方法

1. 一个目标只做一件事，用动词和可见结果描述："搜索包含 invoice 的订单并打开第一条"。
2. 不写站点专用步骤和写死的字段值，那是这个引擎刻意不做的事。需要具体数据时让目标自己说明范围，文字由小模型生成。
3. 目标里写明停止条件："看到订单详情页就停"，否则 Agent 可能一直找下一步。
4. 有破坏性的操作（删除、付款）不要放进目标。要测就用一次性测试数据，而且在非生产环境。

## 验证

`DONE` 只表示模型认为完成。判定通过必须有独立手段：查 API 返回、读数据库、读最终页面的值。`jev_run.py` 的结果是三态：`PASS`（done 且验证通过）、`UNVERIFIED`（done 但没给验证命令）、`FAIL`。报告里把 `UNVERIFIED` 单独列出，不要当成通过。

## 限制

不支持 shadow root、iframe、canvas、文件上传、弹出新标签页、嵌套滚动和任意键盘控件，被测页面用到这些就回退引擎 B 或 `revium-browser-test`。多个自有标签页共用你现有的 Chrome 配置，会带着你的登录态，所以别在未隔离的生产账号上跑。每次运行是真实付费调用，不要放进 CI，也不要循环自动重试，浏览器上的变更操作不重试。

## 参考

引擎的设计和已知取舍见 `$JEV_ULTRAFAST_DIR/README.md` 和 `docs/performance.md`。
