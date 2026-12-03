// ego-jev runner: code-owned step loop inside one ego Node process.
// Each step: full_page snapshot -> candidate list -> Jev picks the target (Choice + companion Noul)
// -> Jev judges write risk for the pick -> gate -> act on the snapshot ref -> verify.
// Anything unsure, write-looking or failing stops and hands back to Claude.
//
// Call (the only command shape the sandbox allows):
//   ego-browser nodejs -e 'globalThis.EGO_JEV={...}; await import("<skill-dir>/scripts/run.mjs")'
// Config: see SKILL.md. Output: one JSON line "EGO_JEV_RESULT {...}"; the viewport snapshot follows only when a step was handed back.

const { execFileSync } = await import("node:child_process");
const { appendFileSync, mkdirSync, writeFileSync } = await import("node:fs");

const cfg = globalThis.EGO_JEV;
const GATE = { exists: 0.7, p: 0.7, write: 0.3, ...(cfg?.gate || {}) };
const MODEL = cfg?.model || "jev-latest";
const KEYCHAIN_SERVICE = "typesafe-api-key";
const KEY_HINT = `! security add-generic-password -s ${KEYCHAIN_SERVICE} -a "$USER" -w`;
const MAX_OPTIONS = 250; // Jev Choice accepts up to 255 options
const KEY_NAME = /^[A-Za-z0-9+]{1,30}$/; // Playwright-style key names such as Enter, Tab, Shift+Tab
// Second line of defence behind Jev's write-risk Noul. No \b around CJK words: \b needs \w on both sides.
const WRITE_WORDS = new RegExp(
  "\\b(submit|save|delete|remove|discard|reset|revoke|deactivate|decline|trash|unlink|wipe|overwrite|send|post|publish|confirm|pay|buy|purchase|checkout|create|update|archive|approve|reject|merge|deploy|upload|sign out|log ?out|unsubscribe|transfer)\\b" +
  "|提交|保存|删除|移除|丢弃|重置|撤销|停用|发送|发布|确认|支付|付款|购买|下单|创建|更新|归档|批准|拒绝|合并|部署|上传|退出|注销|取消|转账",
  "i",
);
// One row per action: what Jev is asked, which roles are candidates, how code performs it.
const ACTIONS = {
  click: { choice: "Which element on this page should the user click to achieve `user_goal`?", run: (page, sel, st) => page.click(sel, { label: st.goal.slice(0, 40) }) },
  fill: { choice: "Which input field on this page should the user type into to achieve `user_goal`?", roles: /^(textfield|textbox|searchbox|combobox|textarea|spinbutton)$/, run: (page, sel, st) => page.fill(sel, String(st.value)) },
  select: { choice: "Which dropdown on this page should the user change to achieve `user_goal`?", roles: /^(combobox|listbox|select|popup_button)$/, run: (page, sel, st) => page.selectOption(sel, st.value) },
  press: { choice: "Which element on this page should have keyboard focus to achieve `user_goal`?", run: (page, sel, st) => page.press(sel, st.key) },
};
const LANDMARK = /^(banner|navigation|main|complementary|contentinfo|dialog|alertdialog|form|search|region|menu|menubar|tablist|toolbar)$/;
const GROUP = /^(group|radiogroup|fieldset|listitem|row|article)$/; // named ones say what a button belongs to

class StepError extends Error {
  constructor(reason, message) { super(message); this.reason = reason; }
}

let KEY = null; // read lazily so a finish-only or zero-step run never touches the keychain
function apiKey() {
  if (KEY !== null) return KEY;
  try {
    KEY = execFileSync("/usr/bin/security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"], { encoding: "utf8" }).trim();
  } catch {
    KEY = null;
    throw new StepError("jev_error", `TypeSafe key not in keychain. The user runs once: ${KEY_HINT}`);
  }
  if (!KEY) throw new StepError("jev_error", `TypeSafe key in keychain is empty. The user runs once: ${KEY_HINT}`);
  return KEY;
}

// ---------- snapshot -> candidates ----------
export function parseSnapshot(text) {
  if (typeof text !== "string") throw new StepError("snapshot_format", `snapshot is ${typeof text}, expected text`);
  const lines = text.split("\n");
  const out = [];
  const stack = []; // ancestors: [{indent, role, name}]
  let heading = "(top of page)";
  let refLines = 0;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const s = raw.trim();
    if (!s) continue;
    if (/\bref=\d+/.test(s)) refLines++;
    const indent = raw.length - raw.trimStart().length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const m = s.match(/^([a-z_]+)(?: "([^"]*)")?(?: \[(.*)\])?$/i);
    const role = m ? m[1] : s.split(" ")[0];
    let name = m && m[2] ? m[2] : "";
    const anc = [...stack].reverse(); // ancestors only, not the node itself
    const region = anc.find((x) => LANDMARK.test(x.role));
    const group = anc.find((x) => GROUP.test(x.role) && x.name);
    stack.push({ indent, role, name });
    if (role === "heading") {
      for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        const t = lines[j].match(/text "(.*)"/);
        if (t) { heading = t[1]; break; }
      }
    }
    const attrs = m && m[3] ? m[3] : "";
    const ref = attrs.match(/(?:^|, )ref=(\d+)/);
    if (!ref) continue;
    if (!name) {
      for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
        const ind = lines[j].length - lines[j].trimStart().length;
        if (ind <= indent) break;
        const t = lines[j].match(/(?:text|image) "(.*)"/);
        if (t) { name = t[1]; break; }
      }
    }
    const url = attrs.match(/url=(.+?)(?:, [a-z_]+=|$)/);
    const extra = attrs.split(", ").filter((a) => !/^(ref|loc|url)=/.test(a) && !/^https?:/.test(a)).join(", ");
    out.push({
      ref: ref[1], role, name: name.replace(/\s+/g, " ").slice(0, 100), section: heading.slice(0, 80),
      region: region ? region.role + (region.name ? ` "${region.name}"` : "") : null,
      group: group ? `${group.role} "${group.name.replace(/\s+/g, " ").slice(0, 80)}"` : null,
      url: url ? url[1] : null, extra: extra || null,
    });
  }
  if (refLines > 0 && out.length === 0) throw new StepError("snapshot_format", `snapshot has ${refLines} ref lines but none parsed; ego snapshot format may have changed`);
  return out;
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
function describe(c) {
  return `${c.role} labelled "${c.name}"` +
    (c.extra ? ` (${c.extra})` : "") +
    (c.group ? `, inside ${c.group}` : "") +
    (c.region ? `, inside ${c.region}` : "") +
    `, under the heading "${c.section}"` +
    (c.url ? `, links to ${c.url}` : "");
}

// ---------- Jev ----------
async function jev(state, questions) {
  const headers = new Headers({ "Content-Type": "application/json" });
  headers.set("Authorization", "Bearer " + apiKey());
  for (let i = 0; i < 4; i++) {
    let r;
    try {
      r = await fetch("https://api.typesafe.ai/v1/systemone", { method: "POST", headers, body: JSON.stringify({ model: MODEL, state, questions }) });
    } catch (e) {
      if (i < 3) { await new Promise((res) => setTimeout(res, 1000 * 2 ** i)); continue; }
      throw new StepError("jev_error", `TypeSafe unreachable: ${e.message}`);
    }
    if (r.ok) {
      try { return await r.json(); } catch (e) { throw new StepError("jev_error", `TypeSafe returned a body that is not JSON: ${e.message}`); }
    }
    if ([429, 500, 502, 503, 504, 529].includes(r.status) && i < 3) { await new Promise((res) => setTimeout(res, 1000 * 2 ** i)); continue; }
    throw new StepError("jev_error", `TypeSafe HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
}
const num = (v, what) => {
  if (typeof v !== "number" || Number.isNaN(v)) throw new StepError("jev_error", `Jev answer missing ${what}`);
  return v;
};

const choiceFor = (action, keys, opts) => ({ type: "choice", instructions: ACTIONS[action].choice, criteria: Object.fromEntries(keys.map((k) => [k, opts[k]])) });

async function pick(cands, goal, action, pageTitle, pageUrl) {
  const opts = {}, keyToCand = {};
  for (const c of cands) {
    const k = `${c.role}_${slug(c.name) || "unnamed"}_r${c.ref}`;
    opts[k] = describe(c); keyToCand[k] = c;
  }
  const keys = Object.keys(opts);
  const chunks = [];
  for (let i = 0; i < keys.length; i += MAX_OPTIONS) chunks.push(keys.slice(i, i + MAX_OPTIONS));
  const qs = {
    exists: {
      type: "noul",
      instructions: `Is there an element in \`elements_on_page\` that the user can ${action === "fill" ? "type into" : "use"} to achieve \`user_goal\`?`,
      criteria: {
        true: "One listed element directly does what `user_goal` asks",
        false: "No listed element does what `user_goal` asks, for example the goal needs a feature or page this one does not show",
      },
    },
  };
  chunks.forEach((ch, i) => { qs[`target_${i}`] = choiceFor(action, ch, opts); });
  const t0 = performance.now();
  const r = await jev({ page_title: pageTitle, page_url: pageUrl, user_goal: goal, elements_on_page: keys.map((k) => opts[k]) }, qs);
  let calls = 1;
  let finalAns = r.answers?.target_0;
  if (chunks.length > 1) {
    const ws = chunks.map((_, i) => r.answers?.[`target_${i}`]?.choice);
    if (ws.some((w) => !keyToCand[w])) throw new StepError("jev_error", "Jev answer missing a chunk winner");
    const r2 = await jev({ page_title: pageTitle, page_url: pageUrl, user_goal: goal }, { target: choiceFor(action, ws, opts) });
    calls++;
    finalAns = r2.answers?.target;
  }
  const cand = keyToCand[finalAns?.choice];
  if (!cand) throw new StepError("jev_error", "Jev answer missing the chosen option");
  const probs = Object.entries(finalAns.probabilities || {}).sort((a, b) => b[1] - a[1]);
  return {
    cand, p: num(finalAns.probabilities?.[finalAns.choice], "choice probability"), exists: num(r.answers?.exists?.noul, "exists noul"),
    top: probs.slice(0, 5).filter(([k]) => keyToCand[k]).map(([k, p]) => ({ ...keyToCand[k], p: +p.toFixed(3) })),
    jev_s: +((performance.now() - t0) / 1000).toFixed(2), calls, model: r.model, tokens: r.usage?.input_tokens,
  };
}

// Write risk for the picked element: probability that this step changes data stored by the site.
async function writeRisk(c, step, pageTitle, pageUrl) {
  const q = step.then_press
    ? {
        type: "noul",
        instructions: `On the page \`page_title\`, would pressing ${step.then_press} after ${step.action === "fill" ? "typing into" : "choosing a value in"} the ${describe(c)} submit a form that changes data stored by the site?`,
        criteria: {
          true: "The key submits a form that creates, edits, sends or deletes something, such as a new task, a comment, a message or an order",
          false: "The key only runs a search or filter, moves focus, or does nothing beyond what is entered",
        },
      }
    : {
        type: "noul",
        instructions: `On the page \`page_title\`, would ${step.action === "press" ? `pressing ${step.key} on` : "activating"} the ${describe(c)} change data stored by the site?`,
        criteria: {
          true: "It saves, submits, sends, deletes, buys, publishes, approves or changes an account setting, completes or removes a record, or records a vote, rating, like, reaction or feedback answer",
          false: "It only navigates, opens or closes a menu or panel, expands a section, searches, filters, sorts, copies text, or changes a display preference on this device",
        },
      };
  const r = await jev({ page_title: pageTitle, page_url: pageUrl }, { w: q });
  return num(r.answers?.w?.noul, "write-risk noul");
}

// ---------- verify ----------
const EXPECT_KEYS = ["url", "selector", "text", "gone", "timeout"];
const hasExpect = (expect) => !!expect && ["url", "selector", "text", "gone"].some((k) => expect[k]);
const bodyHas = (t) => document.body.innerText.toLowerCase().includes(t.toLowerCase()); // runs in the page
// Which expect conditions already hold before the action. A condition that held before proves nothing about the action.
async function expectState(page, expect) {
  const st = {};
  if (expect.url) st.url = new RegExp(expect.url).test(await page.url());
  if (expect.selector) st.selector = await page.waitForSelector(expect.selector, { state: "visible", timeout: 1 }).then(() => true, () => false);
  if (expect.text) st.text = await page.evaluate(bodyHas, expect.text).catch(() => false);
  if (expect.gone) st.gone = !(await page.evaluate(bodyHas, expect.gone).catch(() => true));
  return st;
}
async function verify(page, expect, before) {
  if (!hasExpect(expect)) return { ok: true, skipped: true };
  const timeout = expect.timeout ?? 8000;
  const t0 = Date.now(); // one budget for all conditions
  const left = () => Math.max(1, timeout - (Date.now() - t0));
  try {
    if (expect.url) await page.waitForURL(new RegExp(expect.url), { timeout: left() });
    if (expect.selector) await page.waitForSelector(expect.selector, { state: "visible", timeout: left() });
    if (expect.text) await page.waitForFunction(bodyHas, expect.text, { timeout: left() });
    if (expect.gone) await page.waitForFunction((t) => !document.body.innerText.toLowerCase().includes(t.toLowerCase()), expect.gone, { timeout: left() });
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 160) };
  }
  const keys = Object.keys(before);
  return { ok: true, weak: keys.length > 0 && keys.every((k) => before[k] === true) };
}

// ---------- config check ----------
function checkStep(st, i) {
  if (!st || typeof st.goal !== "string" || !st.goal.trim()) return `step ${i}: goal is required`;
  if (!Object.hasOwn(ACTIONS, st.action)) return `step ${i}: unknown action "${st.action}"`;
  if ((st.action === "fill" || st.action === "select") && (st.value === undefined || st.value === null)) return `step ${i}: ${st.action} needs a value`;
  if (st.action === "press" && !(typeof st.key === "string" && KEY_NAME.test(st.key))) return `step ${i}: press needs a key name, e.g. key: "Enter"`;
  if (st.then_press !== undefined) {
    if (st.action !== "fill" && st.action !== "select") return `step ${i}: then_press only goes with fill or select; use a separate press step`;
    if (!(typeof st.then_press === "string" && KEY_NAME.test(st.then_press))) return `step ${i}: then_press must be a key name such as "Enter"`;
  }
  if ("write" in st) return `step ${i}: "write" is no longer used; list the goal in allowWrite instead`;
  if (st.expect !== undefined) {
    if (typeof st.expect !== "object" || st.expect === null) return `step ${i}: expect must be an object`;
    const unknown = Object.keys(st.expect).filter((k) => !EXPECT_KEYS.includes(k));
    if (unknown.length) return `step ${i}: unknown expect key ${unknown.join(", ")}; use url, selector, text, gone or timeout`;
    for (const k of ["url", "selector", "text", "gone"]) {
      if (k in st.expect && !(typeof st.expect[k] === "string" && st.expect[k].trim())) return `step ${i}: expect.${k} must be a non-empty string`;
    }
    if (st.expect.url) { try { new RegExp(st.expect.url); } catch { return `step ${i}: expect.url is not a valid regular expression`; } }
    if ("timeout" in st.expect && !(Number.isFinite(st.expect.timeout) && st.expect.timeout >= 0)) return `step ${i}: expect.timeout must be milliseconds`;
  }
  return null;
}
function checkConfig(c) {
  if (c.allowWrite !== undefined && !(Array.isArray(c.allowWrite) && c.allowWrite.every((g) => typeof g === "string"))) {
    return "allowWrite must be a list of step goals the user approved one by one, e.g. allowWrite: [\"Delete the task Review PR 64\"]";
  }
  if (c.pageUrl !== undefined) { try { new RegExp(c.pageUrl); } catch { return "pageUrl must be a valid regular expression"; } }
  return null;
}

// ---------- main ----------
const results = [];
let stopped = null, task = null, page = null, runDir = null;
let ownSpace = true; // finish() only closes spaces this agent created or already owned
const tRun = performance.now();
const emit = async () => {
  const summary = {
    spaceId: task?.spaceId ?? null, page: page?.label ?? null, url: page ? await page.url().catch(() => null) : null, runDir,
    done: results.filter((r) => r.status === "done").length, weak: results.filter((r) => r.status === "weak").length, total: cfg?.steps?.length ?? 0,
    stopped, total_s: +((performance.now() - tRun) / 1000).toFixed(2), gate: GATE, steps: results,
  };
  if (runDir) {
    try { writeFileSync(`${runDir}/result.json`, JSON.stringify(summary, null, 1)); } catch (e) { summary.write_error = String(e.message || e).slice(0, 160); }
  }
  console.log("EGO_JEV_RESULT " + JSON.stringify(summary));
};

try {
  if (!cfg || !Array.isArray(cfg.steps)) throw new StepError("config_error", "set globalThis.EGO_JEV = { steps: [...] } before importing run.mjs");
  const steps = cfg.steps.map((s) => ({ action: "click", ...s }));
  const bad = checkConfig(cfg) || steps.map(checkStep).find(Boolean);
  if (bad) throw new StepError("config_error", bad);
  const approved = new Set(cfg.allowWrite || []); // write steps run only when their exact goal is listed here

  const dir = cfg.out || `/private/tmp/ego-jev/${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e) { throw new StepError("config_error", `out directory not writable: ${e.message}`); }
  runDir = dir;
  const log = `${runDir}/timing.jsonl`;
  const logRow = (row) => { try { appendFileSync(log, JSON.stringify(row) + "\n", { mode: 0o600 }); } catch {} };

  if (cfg.space != null) {
    const entry = (await listTaskSpaces()).find((s) => s.id === cfg.space);
    if (!entry) throw new StepError("space_missing", `TaskSpace ${cfg.space} no longer exists; ask before starting over in a new space`);
    ownSpace = entry.ownership !== "user" && entry.ownership !== "agentDelegatedToUser";
    task = entry.ownership === "user" ? await claimTaskSpace(cfg.space)
      : entry.ownership === "agentDelegatedToUser" ? await takeOverTaskSpace(cfg.space)
      : await taskSpace(cfg.space); // numeric id resumes the space, per the ego-browser guide
  } else {
    task = await taskSpace(cfg.name || "ego-jev task");
  }
  const urlRe = cfg.pageUrl ? new RegExp(cfg.pageUrl) : null;
  const managed = await task.pages();
  if (managed.length) {
    const urls = await Promise.all(managed.map((p) => p.url().catch(() => "")));
    // One tab: use it (cfg.url may navigate it, pageUrl is checked below). Several: pageUrl must pick exactly one.
    const hits = managed.length === 1 ? managed : urlRe ? managed.filter((_, k) => urlRe.test(urls[k])) : [];
    if (hits.length !== 1) {
      throw new StepError("page_ambiguous", urlRe
        ? `pageUrl matches ${hits.length} of ${managed.length} pages in TaskSpace ${task.spaceId}: ${urls.join(" | ")}`
        : `TaskSpace ${task.spaceId} has ${managed.length} pages; set pageUrl to the one to work in: ${urls.join(" | ")}`);
    }
    page = hits[0];
  } else {
    const tabs = await task.tabs();
    if (!tabs[0]) throw new StepError("space_missing", `TaskSpace ${task.spaceId} has no tab to work in`);
    page = await task.adopt(tabs[0].page);
  }
  if (cfg.url && urlRe && !urlRe.test(cfg.url)) throw new StepError("config_error", "url does not match pageUrl");
  if (cfg.url) { await page.goto(cfg.url); await page.waitForLoadState(); }
  const pageCount = (await task.pages()).length;
  if (urlRe && !urlRe.test(await page.url())) throw new StepError("page_ambiguous", `working page ${await page.url()} does not match pageUrl`);

  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    const row = { i, goal: st.goal, action: st.action };
    const t0 = performance.now();
    const close = (status, extra = {}) => {
      Object.assign(row, extra, { status, s: +((performance.now() - t0) / 1000).toFixed(2) });
      results.push(row);
      logRow(row);
    };
    try {
      const nowPages = (await task.pages()).length;
      if (nowPages !== pageCount) throw new StepError("page_ambiguous", `TaskSpace now has ${nowPages} pages (had ${pageCount}); a step probably opened a new tab. Rerun with pageUrl set to the tab to continue in`);
      let cands = parseSnapshot(await page.snapshot({ scope: "full_page" }));
      const roles = ACTIONS[st.action].roles;
      if (roles) cands = cands.filter((c) => roles.test(c.role));
      row.candidates = cands.length;
      if (!cands.length) { stopped = { reason: "no_candidates", step: i }; close("escalate"); break; }

      const title = await page.title();
      const here = await page.url();
      const pk = await pick(cands, st.goal, st.action, title, here);
      Object.assign(row, { url: here, ref: pk.cand.ref, role: pk.cand.role, name: pk.cand.name, p: +pk.p.toFixed(3), exists: +pk.exists.toFixed(3), jev_s: pk.jev_s, jev_calls: pk.calls, model: pk.model, tokens: pk.tokens });
      row.top = pk.top.map(({ ref, role, name, p }) => ({ ref, role, name, p }));
      if (pk.exists < GATE.exists) { stopped = { reason: "no_match", step: i }; close("escalate"); break; }
      if (pk.p < GATE.p) { stopped = { reason: "low_confidence", step: i }; close("escalate"); break; }

      // Write risk: Jev judges the pick; the keyword list is a backstop. fill/select only submit through then_press.
      const needsRisk = st.action === "click" || st.action === "press" || st.then_press !== undefined;
      if (needsRisk) {
        const t1 = performance.now();
        const risk = await writeRisk(pk.cand, st, title, here);
        row.jev_s = +(row.jev_s + (performance.now() - t1) / 1000).toFixed(2);
        row.jev_calls += 1;
        row.write_risk = +risk.toFixed(3);
        row.write = risk >= GATE.write || WRITE_WORDS.test(pk.cand.name);
        if (row.write && !approved.has(st.goal)) { stopped = { reason: "write_guard", step: i }; close("escalate"); break; }
      }

      const before = hasExpect(st.expect) ? await expectState(page, st.expect) : {};
      const sel = `@${pk.cand.ref}`;
      // No automatic retry on another element: a blocked or failing target goes back to Claude.
      await ACTIONS[st.action].run(page, sel, st);
      if (st.then_press) await page.press(sel, st.then_press);

      const v = await verify(page, st.expect, before);
      row.verify = v.skipped ? "none" : !v.ok ? "fail" : v.weak ? "weak" : "pass";
      if (!v.ok) { stopped = { reason: "verify_failed", step: i }; close("escalate", { verify_error: v.error }); break; }
      close(v.weak ? "weak" : "done"); // weak: every expect condition already held before the action
    } catch (e) {
      stopped = { reason: e.reason || "action_error", step: i };
      close("escalate", { error: String(e.message || e).slice(0, 200) });
      break;
    }
  }
} catch (e) {
  stopped = { reason: e.reason || "setup_error", step: null, error: String(e.message || e).slice(0, 200) };
}

await emit();
if (stopped && page) console.log(await page.snapshot()); // Claude needs the page only when a step comes back
if (!stopped && cfg.snapshot) console.log(await page.snapshot());
if (!stopped && cfg.finish) {
  if (ownSpace) { await task.finish({ keep: [] }); console.log("finished space"); }
  else console.log(`not finished: TaskSpace ${task.spaceId} was taken over from the user; leave closing it to them`);
}
