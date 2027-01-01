import { during, el } from "./el.js";
export const v_flex = () => el("v"), h_flex = () => el("h");
class State { constructor() { this.v = ""; this.focused = 0; this.on_ = {}; } static new() { return new this(); } value() { return this.v; } set_value(v) { this.v = v; } focus() { this.focused++; } on(e, f) { this.on_[e] = during(f); } }
export class InputState extends State {} export class TextareaState extends State {}
export const Input = { new: (s) => el("input", s) }, Textarea = { new: (s) => el("textarea", s) };
