import { textId } from "./ai";
import type { TextItem } from "./labels";
import fontUrl from "./DejaVuSans.ttf?url";

/** A text as the AI gets it: an id to name it by, and where it sits in the picture (px, top-left origin). */
export type SentText = { id: string; text: string; x: number; y: number };

const LONG_EDGE = 2000;
// shortcut: very wordy drawings send only their first texts; split the drawing if that ever drops labels.
const MAX_TEXTS = 600;

/** Picture of the drawing around its texts (white, dark lines), drawn off-screen by the same viewer as the preview. */
export async function snapshot(dxf: string, texts: TextItem[]): Promise<{ image: string; texts: SentText[] }> {
  const xs = texts.map((t) => t.x);
  const ys = texts.map((t) => t.y);
  // Frame the texts, not the drawing's extents: a stray entity far away would shrink everything to a dot.
  const pad = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.08 + Math.max(...texts.map((t) => t.h), 1) * 4;
  const [minX, maxX, minY, maxY] = [Math.min(...xs) - pad, Math.max(...xs) + pad, Math.min(...ys) - pad, Math.max(...ys) + pad];
  const aspect = (maxX - minX) / (maxY - minY);
  const width = aspect >= 1 ? LONG_EDGE : Math.max(400, Math.round(LONG_EDGE * aspect));
  const height = aspect >= 1 ? Math.max(400, Math.round(LONG_EDGE / aspect)) : LONG_EDGE;

  const box = document.createElement("div");
  box.style.cssText = `position:fixed;left:${-width - 100}px;top:0;width:${width}px;height:${height}px;pointer-events:none`;
  box.setAttribute("aria-hidden", "true");
  document.body.append(box);
  const url = URL.createObjectURL(new Blob([dxf], { type: "application/dxf" }));
  const [{ DxfViewer }, three] = await Promise.all([import("dxf-viewer"), import("three")]);
  const viewer = new DxfViewer(box, {
    canvasWidth: width, canvasHeight: height, autoResize: false, clearColor: new three.Color("#ffffff"), colorCorrection: true, preserveDrawingBuffer: true,
  });
  try {
    await viewer.Load({ url, fonts: [fontUrl] });
    const origin = viewer.GetOrigin();
    viewer.FitView(minX - origin.x, maxX - origin.x, minY - origin.y, maxY - origin.y, 0);
    viewer.Render();
    const image = viewer.GetCanvas().toDataURL("image/png");
    const sent = texts.slice(0, MAX_TEXTS).map((t, i) => {
      const at = viewer.SceneToCanvasCoord(t.x - origin.x, t.y - origin.y);
      return { id: textId(i), text: t.text.slice(0, 1000), x: Math.round(at.x), y: Math.round(at.y) };
    });
    return { image, texts: sent };
  } finally {
    viewer.GetRenderer()?.forceContextLoss();
    viewer.Destroy();
    URL.revokeObjectURL(url);
    box.remove();
  }
}
