"""Engine A runner: one goal, jev-ultrafast Agent, timed, with an independent check.

uv run --project "$JEV_ULTRAFAST_DIR" --env-file "$JEV_ULTRAFAST_DIR/.env" \
    python jev_run.py --url http://localhost:3000 --goal 'Sign up with a new email and reach the dashboard' \
    --out runs/signup-1 --verify-cmd './check_signup.sh'

Repeat --goal for an ordered list. --verify-cmd is a shell command that exits 0 only when the real outcome is right
(query the API, read the database, grep the final page). A DONE choice alone never counts as a pass.
Exit code: 0 PASS, 1 FAIL, 2 UNVERIFIED. Paid API calls: do not run this from CI.
"""
import argparse, datetime, json, pathlib, subprocess, sys, time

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
final, error, result = None, None, "FAIL"


def write_records():
    """Writes the run folder whatever happened, so a failed run is archived too."""
    global result
    total_s = round(time.perf_counter() - t0, 3)
    verified, verify_out = None, ""
    if a.verify_cmd:
        try:
            r = subprocess.run(a.verify_cmd, shell=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                               text=True, timeout=120)
            verified, verify_out = r.returncode == 0, r.stdout[-2000:]
        except subprocess.TimeoutExpired as e:
            partial = e.output.decode(errors="replace") if isinstance(e.output, bytes) else (e.output or "")
            verified, verify_out = False, f"verify timed out after 120 s: {partial[-1800:]}"
    status = final["status"] if final else "error"
    history = final["history"] if final else []
    result = ("PASS" if status == "done" and verified else
              "UNVERIFIED" if status == "done" and verified is None else "FAIL")
    summary = {"started": started, "url": a.url, "goals": a.goal, "agent_status": status,
               "final_url": final["page"]["url"] if final else None, "total_s": total_s,
               "n_actions": len(history), "verified": verified, "verify_output": verify_out,
               "error": error, "result": result}
    (out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")
    (out / "ticks.jsonl").write_text("\n".join(json.dumps(r) for r in ticks), encoding="utf-8")
    (out / "actions.json").write_text(json.dumps(history, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
    print(json.dumps({k: summary[k] for k in ("agent_status", "verified", "result", "total_s", "n_actions")}, ensure_ascii=False))


try:
    with Agent(a.url, a.goal, screenshots=a.screenshots) as agent:
        for state in agent.run():
            final = state
            row = {"t_s": round(time.perf_counter() - t0, 3), "status": state["status"],
                   "actions": len(state["history"]), "elapsed_ms": state["elapsed_ms"]}
            ticks.append(row)
            print(f"{row['elapsed_ms']:>6} ms  {row['actions']} actions  {row['status']}")
except Exception as e:
    error = repr(e)[:500]
    raise
finally:
    write_records()

sys.exit({"PASS": 0, "UNVERIFIED": 2}.get(result, 1))
