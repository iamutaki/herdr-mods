import { el } from "./el.js";
export class View {}
export const div = () => el("div"), svg = (a) => el("svg", a), image = (a) => el("image", a);
