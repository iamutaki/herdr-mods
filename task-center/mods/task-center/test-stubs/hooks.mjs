export async function resolve(spec, ctx, next) {
  if (["gpui-kit", "gpui-base", "herdr"].includes(spec)) return { url: new URL(`./stub-${spec}.js`, import.meta.url).href, shortCircuit: true };
  return next(spec, ctx);
}
