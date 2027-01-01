import { el } from "./el.js";
export class View {}
export const div = () => el("div"), svg = (a) => el("svg", a), image = (a) => el("image", a);
// A path keeps its points: [["move_to", x, y], ["line_to", x, y], ["curve_to", x, y, cx, cy], ...].
export const PathBuilder = {
  stroke(width) {
    const path = { width, points: [], dash: undefined, dash_array(values) { path.dash = values; return path; }, build: () => path };
    for (const op of ["move_to", "line_to", "curve_to"]) path[op] = (...at) => (path.points.push([op, ...at]), path);
    return path;
  },
};
globalThis.window = { paint_path: (path, color) => el("path", { path, color }) };
