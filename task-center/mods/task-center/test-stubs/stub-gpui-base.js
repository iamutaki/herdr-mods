import { during, el } from "./el.js";
export const v_flex = () => el("v"), h_flex = () => el("h");
class State { constructor() { this.v = ""; this.focused = 0; this.on_ = {}; } static new() { return new this(); } value() { return this.v; } set_value(v) { this.v = v; } focus() { this.focused++; } on(e, f) { this.on_[e] = during(f); } }
export class InputState extends State {}
// The caret stays at the end unless a test moves it.
export class TextareaState extends State {
  selected_range() { return this.range ?? { start: this.v.length, end: this.v.length }; }
  set_selected_range(range) { this.range = range; }
  replace(text) { const { start, end } = this.selected_range(); this.v = this.v.slice(0, start) + text + this.v.slice(end); this.range = { start: start + text.length, end: start + text.length }; this.on_.change?.({}, { notify() {}, timer: {} }); }
}
export const Input = { new: (s) => el("input", s) }, Textarea = { new: (s) => el("textarea", s) };
