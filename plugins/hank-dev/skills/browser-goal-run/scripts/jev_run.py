"""Engine A runner: one goal, jev-ultrafast Agent, timed, with an independent check.

uv run --project "$JEV_ULTRAFAST_DIR" --env-file "$JEV_ULTRAFAST_DIR/.env" \
    python jev_run.py --url http://localhost:3000 --goal 'Sign up with a new email and reach the dashboard' \
    --out runs/signup-1 --verify-cmd './check_signup.sh'

Repeat --goal for an ordered list. --verify-cmd is a shell command that exits 0 only when the real outcome is right
(query the API, read the database, grep the final page). A DONE choice alone never counts as a pass.
Paid API calls: do not run this from CI.
"""
import argparse, datetime, json, pathlib, subprocess, time

from jev_ultrafast import Agent

p = argparse.ArgumentParser()
p.add_argument("--url", required=True)
p.add_argument("--goal", action="append", required=True)
p.add_argument("--out", required=True, help="run folder, created if missing")
p.add_argument("--verify-cmd", help="independent outcome check, exit 0 = pass")
p.add_argument("--screenshots", action="store_true", help="optional; the model does not consume them")
a = p.parse_args()

out = pathlib.Path(a.out)
out.mkdir(parents=True, exist_ok=True)
started = datetime.datetime.now().isoformat(timespec="seconds")
t0 = time.perf_counter()
ticks = []

with Agent(a.url, a.goal, screenshots=a.screenshots) as agent:
    for state in agent.run():
        row = {"t_s": round(time.perf_counter() - t0, 3), "status": state["status"],
               "actions": len(state["history"]), "elapsed_ms": state["elapsed_ms"]}
        ticks.append(row)
        print(f"{row['elapsed_ms']:>6} ms  {row['actions']} actions  {row['status']}")
    final = state

total_s = round(time.perf_counter() - t0, 3)
verified, verify_out = None, ""
if a.verify_cmd:
    r = subprocess.run(a.verify_cmd, shell=True, capture_output=True, text=True, timeout=120)
    verified, verify_out = r.returncode == 0, (r.stdout + r.stderr)[-2000:]

summary = {"started": started, "url": a.url, "goals": a.goal, "agent_status": final["status"],
           "final_url": final["page"]["url"], "total_s": total_s, "n_actions": len(final["history"]),
           "verified": verified, "verify_output": verify_out,
           "result": "PASS" if (final["status"] == "done" and verified) else ("UNVERIFIED" if final["status"] == "done" and verified is None else "FAIL")}
(out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1))
(out / "ticks.jsonl").write_text("\n".join(json.dumps(r) for r in ticks))
(out / "actions.json").write_text(json.dumps(final["history"], ensure_ascii=False, indent=1, default=str))
print(json.dumps({k: summary[k] for k in ("agent_status", "verified", "result", "total_s", "n_actions")}, ensure_ascii=False))
