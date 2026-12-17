import type { FlowScope, FlowSourceDetail } from './mstp-flow';
export interface MstpDiagramImage {
  theme: 'light' | 'dark';
  scope: FlowScope;
  allNodes: boolean;
  sourceDetail?: FlowSourceDetail;
  dataUrl: string | null;
  width: number;
  height: number;
  background: string;
  panel: string;
  text: string;
  muted: string;
}

/** Capture the actual SVG with resolved theme styles. Draw labels with the page's
 * loaded fonts on canvas so SVG image font isolation cannot change typography. */
export async function captureMstpDiagram(svg: SVGSVGElement | null, theme: 'light' | 'dark', scope: FlowScope, allNodes: boolean, sourceDetail: FlowSourceDetail = 'grouped'): Promise<MstpDiagramImage> {
  const host = document.createElement('div');
  host.dataset.aceTheme = theme;
  host.style.cssText = 'position:fixed;left:-20000px;top:0;pointer-events:none;';
  document.body.append(host);
  try {
    const clone = svg?.cloneNode(true) as SVGSVGElement | undefined;
    if (clone) {
      // Inspection is transient UI state: report the complete, undimmed flow.
      clone.querySelectorAll('[data-sankey-hit]').forEach(element => element.remove());
      clone.querySelectorAll('[data-inspection]').forEach(element => element.removeAttribute('data-inspection'));
      host.append(clone);
    }
    const palette = getComputedStyle(host);
    const token = (name: string) => palette.getPropertyValue(`--ace-${name}`).trim();
    const result: MstpDiagramImage = { theme, scope, allNodes, sourceDetail, dataUrl: null, width: 1120, height: 400,
      background: token('bg-elevated'), panel: token('bg-panel'), text: token('text'), muted: token('text-muted') };
    if (!clone) return result;
    const box = clone.viewBox.baseVal;
    result.width = box.width; result.height = box.height;
    clone.setAttribute('width', String(box.width)); clone.setAttribute('height', String(box.height));
    // Scoped Vue selectors survive cloning; resolve styles before detaching.
    const labels = [...clone.querySelectorAll('text')].map(element => {
      const style = getComputedStyle(element);
      const textClone = element.cloneNode(true) as Element;
      textClone.querySelectorAll('title').forEach(title => title.remove());
      return { x: Number(element.getAttribute('x')), y: Number(element.getAttribute('y')), text: textClone.textContent ?? '',
        color: style.fill, font: `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`, spacing: style.letterSpacing };
    });
    for (const element of [clone, ...clone.querySelectorAll<SVGElement>('*')]) {
      const style = getComputedStyle(element);
      element.style.fill = style.fill;
      element.style.opacity = style.opacity;
      element.style.stroke = style.stroke;
      element.style.strokeWidth = style.strokeWidth;
      element.style.strokeOpacity = style.strokeOpacity;
    }
    clone.querySelectorAll('text, title').forEach(element => element.remove());
    const serialized = new XMLSerializer().serializeToString(clone);
    await document.fonts.ready;
    const url = URL.createObjectURL(new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' }));
    try {
      const image = new Image();
      await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('Unable to render the request flow.')); image.src = url; });
      const scale = Math.min(3, 16384 / Math.max(result.width, result.height), Math.sqrt(16_000_000 / (result.width * result.height)));
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(result.width * scale); canvas.height = Math.ceil(result.height * scale);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('PDF canvas is unavailable.');
      context.scale(scale, scale); context.fillStyle = result.panel; context.fillRect(0, 0, result.width, result.height);
      context.drawImage(image, 0, 0, result.width, result.height);
      for (const label of labels) {
        context.font = label.font; context.fillStyle = label.color;
        context.letterSpacing = label.spacing === 'normal' ? '0px' : label.spacing;
        context.fillText(label.text, label.x, label.y);
      }
      result.dataUrl = canvas.toDataURL('image/png');
    } finally { URL.revokeObjectURL(url); }
    return result;
  } finally { host.remove(); }
}
