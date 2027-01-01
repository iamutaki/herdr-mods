// Mentioning a project file with @ in the request text, without UI. Offsets are
// UTF-16, as in JavaScript strings and TextareaState.selected_range().

export const MENTION_LIMIT = 8;

// The mention being typed: an "@" at the start of the text or after whitespace,
// and what was typed after it up to the caret. null with a selection, or when
// there is none.
export function mentionAt(text, { start, end }) {
  if (start !== end) return null;
  const found = /(?<!\S)@(\S*)$/.exec(text.slice(0, end));
  return found && { start: found.index, end, query: found[1] };
}

// A path as it stands in the text: in quotes when it has spaces, to stay one path.
const token = (path) => (/\s/.test(path) ? `"${path}"` : path);

// The edit that puts the path in the mention's place: `insert` replaces
// start..end, and the caret goes behind it.
export function replaceMention(text, { start, end }, path) {
  const insert = /^\s/.test(text.slice(end)) ? token(path) : `${token(path)} `;
  return { start, end, insert, caret: start + insert.length };
}

// Whether an inserted path is still in the text as a whole. Anything may stand
// around it, such as ":12", "'s", or backticks, except what makes it a longer
// path or word. In double quotes alone it counts; otherwise a quote beside it
// can be the end of a longer quoted path.
export function hasPath(text, path) {
  const wanted = token(path).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<=")${wanted}(?=")|(?<![\\w./@"-])${wanted}(?![\\w/"]|[.-]\\w)`).test(text);
}

// Where the "@" at `at` is after an edit that ended at `caret`, so that Escape
// stays with that one "@". null when the edit replaced it, or may have.
export function movedAt(at, before, after, caret) {
  const most = Math.min(before.length, after.length);
  let tail = 0;
  while (tail < Math.min(most, after.length - caret) && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  let head = 0;
  while (head < most - tail && before[head] === after[head]) head++;
  const removed = before.length - tail - head, added = after.length - tail - head;
  // Text put in place of what followed the "@" may have brought its own.
  if (at < head && !(removed && added && head === at + 1)) return at;
  return at >= before.length - tail ? at + after.length - before.length : null;
}

// The files Git tracks under the folder, submodules included, ready for
// matchFiles. Throws one line for the page when Git can't list them.
export async function listFiles(exec, folder) {
  const listed = await exec("git", ["-C", folder, "ls-files", "-z", "--recurse-submodules", "--format=%(objectmode) %(path)"]).catch(() => null);
  if (listed?.code !== 0) throw new Error("Can't list files: the project folder must be a Git repository, and Git 2.38 or later.");
  const paths = [];
  let last;
  const entries = listed.stdout.split("\0");
  // Empty after the last NUL. exec cuts output at 8 MiB without saying so, and
  // then this is half a path, which must not be offered.
  entries.pop();
  for (const entry of entries) {
    const path = entry.slice(7);
    // 160000 is a submodule that is not checked out. A file in a merge conflict
    // is listed once for each side. Quotes and control characters can't be inserted.
    if (path && path !== last && !entry.startsWith("160000") && !/[\p{Cc}"]/u.test(path)) paths.push(path);
    last = path;
  }
  return indexFiles(paths);
}

// Orders the paths once, shortest first, so that matching never sorts: by length
// into buckets, which keeps Git's order within a length.
export function indexFiles(paths) {
  const byLength = [];
  for (const path of paths) (byLength[path.length] ??= []).push(path);
  return byLength.flat().map((path) => {
    const lower = path.toLowerCase();
    return { path, lower, name: lower.lastIndexOf("/") + 1 };
  });
}

// The best matches: the file name starts with the query, then contains it, then
// only the path does; shorter paths first. Case does not matter.
export function matchFiles(index, query, limit = MENTION_LIMIT) {
  const wanted = query.toLowerCase();
  const starts = [], inName = [], inPath = [];
  for (const { path, lower, name } of index) {
    if (!lower.includes(wanted)) continue;
    if (lower.startsWith(wanted, name)) {
      if (starts.push(path) === limit) break;
    } else if (lower.indexOf(wanted, name) >= 0) {
      if (inName.length < limit) inName.push(path);
    } else if (inPath.length < limit) inPath.push(path);
  }
  return [...starts, ...inName, ...inPath].slice(0, limit).map((path) => {
    const cut = path.lastIndexOf("/");
    return { path, name: path.slice(cut + 1), folder: path.slice(0, Math.max(cut, 0)) };
  });
}
