type Child = Node | string | null | undefined | false;

/** Mini helper para crear elementos sin framework. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Omit<HTMLElementTagNameMap[K], 'style' | 'dataset'>> & {
    class?: string;
    style?: string;
    dataset?: Record<string, string>;
  } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { class: cls, style, dataset, ...rest } = props as Record<string, unknown>;
  if (cls) node.className = cls as string;
  if (style) node.setAttribute('style', style as string);
  if (dataset) Object.assign(node.dataset, dataset);
  Object.assign(node, rest);
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

/** Ajusta el tamaño interno de un canvas a su tamaño CSS × devicePixelRatio. */
export function fitCanvas(canvas: HTMLCanvasElement): { w: number; h: number; dpr: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const w = Math.max(1, Math.round(canvas.clientWidth));
  const h = Math.max(1, Math.round(canvas.clientHeight));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  return { w, h, dpr };
}

export const MONO = '600 12px ui-monospace, "Cascadia Mono", "SF Mono", Consolas, monospace';
