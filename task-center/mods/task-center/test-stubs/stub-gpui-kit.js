import { el } from "./el.js";
export class View {}
export const div = () => el("div"), svg = (a) => el("svg", a), image = (a) => el("image", a);
// A path keeps its points: [["move_to", x, y], ["line_to", x, y], ...].
export const PathBuilder = {
  stroke(width) {
    const path = { width, points: [], dash: undefined, dash_array(values) { path.dash = values; return path; }, build: () => path };
    for (const op of ["move_to", "line_to"]) path[op] = (x, y) => (path.points.push([op, x, y]), path);
    return path;
  },
};
globalThis.window = { paint_path: (path, color) => el("path", { path, color }) };
