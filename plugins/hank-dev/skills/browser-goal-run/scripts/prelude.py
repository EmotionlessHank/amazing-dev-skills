# Prepended by run.sh. Helpers such as list_tabs, close_tab, new_tab, activate_tab, js, wait_for_load are provided by browser-harness.
import json, re, time, random, os, datetime

_before = {t['targetId'] for t in list_tabs()}     # the user's tabs at the start: never closed, never read
_mine = set()                                       # tabs this job opened: the only ones cleanup_tabs may close
_orig_new_tab = new_tab
_orig_close_tab = close_tab
LOG = os.environ.get("BGR_LOG", "timing.jsonl")     # set BGR_LOG to put the timing log in the run folder


def new_tab(url="about:blank"):
    existing = {t['targetId'] for t in list_tabs()}  # includes blank tabs the user opened after the start
    tid = _orig_new_tab(url)
    if tid and tid not in existing:                 # new_tab can reuse a blank tab the user already had: never claim that one
        _mine.add(tid)
    return tid


def close_tab(tid):
    """Closes only a tab this job opened; any other id is left alone."""
    if tid in _mine:
        _mine.discard(tid)
        _orig_close_tab(tid)


def cleanup_tabs():
    for tid in list(_mine):
        try:
            close_tab(tid)
        except Exception:
            pass
    _mine.clear()


def human(a=3, b=6):
    time.sleep(random.uniform(a, b))


class step:
    """with step("ctrip MEL-BKK", site="ctrip") as t: ...   t.kw["wait_s"] = 2.4
    Appends one JSON line {label, start, s, ...kw, error?} to LOG when the block ends."""
    def __init__(self, label, **kw):
        self.label, self.kw = label, kw

    def __enter__(self):
        self._t = time.perf_counter()
        self._s = datetime.datetime.now().isoformat(timespec="milliseconds")
        return self

    def __exit__(self, et, ev, tb):
        rec = {"label": self.label, "start": self._s, "s": round(time.perf_counter() - self._t, 3), **self.kw}
        if et:
            rec["error"] = repr(ev)[:200]
        with open(LOG, "a") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def open_visible(url, load_timeout=None):
    """Open a new tab and bring it to the front. A tab left in the background can stay on a skeleton screen
    for 30 seconds or more (seen on Ctrip); in front, the same page rendered in about 3 seconds."""
    tid = new_tab(url)
    if not tid:
        raise RuntimeError(f"new_tab returned no tab for {url}")
    activate_tab(tid)
    try:
        wait_for_load(load_timeout) if load_timeout else wait_for_load()
    except Exception:
        pass
    return tid


def wait_ready(is_ready, timeout=30, poll=0.5, stable=0):
    """Poll document.body.innerText until is_ready(text) is true. stable=N also requires the text length to be
    unchanged for N polls in a row. Returns (ok, seconds, text). Never wait on a fixed sleep."""
    t0, last, same, txt = time.perf_counter(), -1, 0, ""
    while time.perf_counter() - t0 < timeout:
        try:
            txt = js("document.body.innerText") or ""
        except Exception:
            txt = ""
        same = same + 1 if len(txt) == last else 0
        last = len(txt)
        if is_ready(txt) and same >= stable:
            return True, round(time.perf_counter() - t0, 3), txt
        time.sleep(poll)
    return False, round(time.perf_counter() - t0, 3), txt
