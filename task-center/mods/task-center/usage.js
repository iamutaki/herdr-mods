// Plan limits of Claude Code (saved by claude-usage.sh) and Codex (read by
// codex-usage.sh), and the recent use of agents that report no limits.

const WINDOWS = [["five_hour", "5-hour"], ["seven_day", "Weekly"]];
// Exactly what setUsage writes, for the default and for a named account
// (`claude-<name>`, the same name rule as core.js's ACCOUNT_NAME). A command
// that does more is the person's own.
const OURS = /^sh '(?:[^']|'\\'')*\/task-center\/claude-usage\.sh'(?: claude-(?!-)(?!__proto__$)[\w.-]+)?$/;

const parseReports = (text) => text.split("\n").flatMap((line) => {
  try {
    const r = JSON.parse(line);
    return r?.rate_limits ? [r] : [];
  } catch {
    return [];
  }
});

// Input: the saved reports, one JSON object per line. `now` in milliseconds.
// Several sessions report, some of them old. Within one window use only grows,
// so the latest window and its highest number are the current ones.
export function readUsage(text, now) {
  const reports = parseReports(text);
  if (!reports.length) return null;
  const limits = WINDOWS.flatMap(([key, label]) => {
    const seen = reports.map((r) => r.rate_limits[key]).filter((w) => Number.isFinite(w?.used_percentage) && Number.isFinite(w?.resets_at));
    if (!seen.length) return [];
    const resets = Math.max(...seen.map((w) => w.resets_at));
    // The same window can be reported with slightly different ends.
    const used = Math.max(...seen.filter((w) => resets - w.resets_at < 300).map((w) => w.used_percentage));
    const over = resets * 1000 <= now;
    return [{ key, label, used: over ? 0 : Math.min(100, Math.max(0, used)), resets: over ? null : resets * 1000 }];
  });
  return { at: Math.max(...reports.map((r) => Number(r.at) || 0)) * 1000, limits };
}

const windowLabel = (minutes) => (minutes === 300 ? "5-hour" : minutes === 10080 ? "Weekly" : minutes >= 1440 ? `${Math.round(minutes / 1440)}-day` : `${Math.round(minutes / 60)}-hour`);

// Codex accounts, last used first: [{ plan, at, limits }]. Sessions don't name
// their account, but each account's longest window ends at its own time.
export function readCodex(text, now) {
  const accounts = [];
  for (const { at, rate_limits: r } of parseReports(text)) {
    const time = Date.parse(at);
    const windows = [r.primary, r.secondary].filter((w) => Number.isFinite(w?.used_percent) && Number.isFinite(w?.resets_at) && w.window_minutes > 0);
    if (!windows.length || !time) continue;
    const ends = windows.reduce((a, b) => (b.window_minutes > a.window_minutes ? b : a)).resets_at;
    if (ends * 1000 <= now) continue;
    const plan = r.plan_type ?? "";
    const same = accounts.find((a) => a.plan === plan && Math.abs(a.ends - ends) < 300);
    if (!same) accounts.push({ plan, at: time, ends, windows });
    else if (time > same.at) Object.assign(same, { at: time, windows });
  }
  return accounts.sort((a, b) => b.at - a.at).map(({ plan, at, windows }) => ({
    plan: plan && plan[0].toUpperCase() + plan.slice(1),
    at,
    limits: windows.map((w) => {
      const over = w.resets_at * 1000 <= now;
      return { key: `codex-${w.window_minutes}`, label: windowLabel(w.window_minutes), used: over ? 0 : Math.min(100, Math.max(0, w.used_percent)), resets: over ? null : w.resets_at * 1000 };
    }),
  }));
}

// { sessions, tokens }, or null when the output is not understood.
export function readOpenCode(text) {
  try {
    const { sessions, tokens: t } = JSON.parse(text);
    const tokens = [t.input, t.output, t.reasoning, t.cache?.read, t.cache?.write].reduce((a, b) => a + (b || 0), 0);
    return Number.isFinite(sessions) ? { sessions, tokens } : null;
  } catch {
    return null;
  }
}

export function readHermes(text) {
  const number = (label) => Number(text.match(new RegExp(`${label}:\\s+([\\d,]+)`))?.[1].replaceAll(",", "") ?? NaN);
  const [sessions, tokens] = [number("Sessions"), number("Total tokens")];
  return Number.isFinite(sessions) && Number.isFinite(tokens) ? { sessions, tokens } : null;
}

// A bare number of sessions, for agents that don't tell their tokens.
export const readCount = (text) => (/^\s*\d+\s*$/.test(text) ? { sessions: Number(text) } : null);

export const short = (n) => (n >= 999500 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));

export function timeUntil(ms) {
  const minutes = Math.max(1, Math.round(ms / 60000));
  const [d, h, m] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

const settingsOf = (text) => {
  let settings;
  try {
    settings = text?.trim() ? JSON.parse(text) : {};
  } catch {
    throw new Error("Claude Code's settings.json can't be read");
  }
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error("Claude Code's settings.json can't be read");
  return settings;
};

// "on", "off", or "other" when Claude Code already has another status line.
export function usageState(text) {
  const line = settingsOf(text).statusLine;
  return !line ? "off" : OURS.test(line.command) ? "on" : "other";
}

// Claude Code's settings with the status line added or removed. For a named
// account the line names it, so that account's reports stay apart; the name
// comes from this mod's own accounts list.
export function setUsage(text, on, script, account = "") {
  if (account && !/^(?!-)(?!__proto__$)[\w.-]+$/.test(account)) throw new Error("Claude Code account is not valid");
  const settings = settingsOf(text);
  if (usageState(text) === "other") throw new Error("Claude Code already has another status line");
  if (on) settings.statusLine = { type: "command", command: `sh '${script.replaceAll("'", "'\\''")}'${account ? ` claude-${account}` : ""}` };
  else delete settings.statusLine;
  return `${JSON.stringify(settings, null, 2)}\n`;
}
