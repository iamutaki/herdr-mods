// Plan limits of Claude Code, as saved by claude-usage.sh.

const WINDOWS = [["five_hour", "5-hour"], ["seven_day", "Weekly"]];
// Exactly what setUsage writes. A command that does more is the person's own.
const OURS = /^sh '(?:[^']|'\\'')*\/task-center\/claude-usage\.sh'$/;

// Input: the saved reports, one JSON object per line. `now` in milliseconds.
// Several sessions report, some of them old. Within one window use only grows,
// so the latest window and its highest number are the current ones.
export function readUsage(text, now) {
  const reports = text.split("\n").flatMap((line) => {
    try {
      const r = JSON.parse(line);
      return r?.rate_limits ? [r] : [];
    } catch {
      return [];
    }
  });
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

// Claude Code's settings with the status line added or removed.
export function setUsage(text, on, script) {
  const settings = settingsOf(text);
  if (usageState(text) === "other") throw new Error("Claude Code already has another status line");
  if (on) settings.statusLine = { type: "command", command: `sh '${script.replaceAll("'", "'\\''")}'` };
  else delete settings.statusLine;
  return `${JSON.stringify(settings, null, 2)}\n`;
}
