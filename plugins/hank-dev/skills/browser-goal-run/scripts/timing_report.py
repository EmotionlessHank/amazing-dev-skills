#!/usr/bin/env python3
"""usage: timing_report.py timing.jsonl [more.jsonl ...]
Prints a markdown summary: total, per-step table, and mean/median/max of the step durations."""
import json, statistics, sys

rows = []
for path in sys.argv[1:]:
    with open(path) as f:
        rows += [json.loads(line) for line in f if line.strip()]
if not rows:
    sys.exit("no rows")

extra = sorted({k for r in rows for k in r if k not in ("label", "start", "s", "error")})
print(f"步骤 {len(rows)} 个，累计 {sum(r['s'] for r in rows):.2f} s，首步开始 {rows[0]['start']}，末步开始 {rows[-1]['start']}\n")
print("| 步骤 | 耗时 s | " + " | ".join(extra) + " | 错误 |")
print("|---|---|" + "---|" * len(extra) + "---|")
for r in rows:
    print(f"| {r['label']} | {r['s']} | " + " | ".join(str(r.get(k, "")) for k in extra) + f" | {r.get('error', '')} |")
v = [r["s"] for r in rows]
print(f"\n均值 {statistics.mean(v):.2f} s，中位数 {statistics.median(v):.2f} s，最大 {max(v):.2f} s，失败 {sum(('error' in r) or (r.get('ok') is False) for r in rows)} 个")
