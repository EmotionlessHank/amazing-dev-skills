# 引擎 B：browser-harness 脚本

适合：比价、取数、核查官方页面，常常要用你已登录的 Chrome 会话。你（或模型）逐步写 Python，browser-harness 提供 `new_tab`、`activate_tab`、`js`、`wait_for_load`、`close_tab` 等函数。

## 运行方式

```bash
export BGR_LOG=<run 文件夹>/timing.jsonl
bash <skill>/scripts/run.sh <run 文件夹>/search.py 280
```

`run.sh` 会先加载 `scripts/prelude.py`，脚本结束或超时时无论如何都会关掉自己开的标签页。需要和别的会话并行时给命令加 `BU_NAME=<名字>`，用独立 daemon，两边的当前标签页不会互相干扰。

## 脚本模板

```python
import re, urllib.parse
for label, url in JOBS:
    tid = None
    with step(label, site="example") as t:
        try:
            tid = open_visible(url)                       # 新标签页并切到前台
            ok, secs, txt = wait_ready(lambda s: "results returned" in s and "Fetching" not in s, timeout=30)
            t.kw["wait_s"], t.kw["ok"] = secs, ok
        finally:
            if tid: close_tab(tid)
    open(f"raw-{label}.txt", "w").write(txt)              # 原文留档，后面可重新解析
```

`prelude.py` 替换了 `new_tab` 和 `close_tab`：`new_tab` 只认领打开前不存在的标签页，`close_tab` 遇到没认领的 id 什么都不做，所以 `finally` 里的 `close_tab` 和 `cleanup_tabs()` 都只会关自己开的标签页。Both are wrapped, so neither can close a tab the user owns.

## 取数方式

1. 读 `document.body.innerText` 再用正则解析，比点选择器稳。解析函数单独写，对着留档的原文反复调，不要重新打开页面。
2. 解析不出时保留原文并在报告里写"没解析出"，不要拿模型的印象补数字。
3. 站点之间口径不同（每人还是合计，含税还是不含税，币种），先在同一班次、同一天上对一次价，确认口径再比较。

## 官方页面核查

政策、规则类结论读一手页面：使领馆、移民局、政府站。搜索摘要和媒体转述只能当线索，报告里分开写"已核实原文"和"只有二手来源"。被 Cloudflare 一类挑战拦住就停手，写"没读到"。可以让一个子代理专门做这件事，给它独立的 `BU_NAME`，并要求它每页 `new_tab` 打开、`finally` 里关闭、不登录、不填表。
