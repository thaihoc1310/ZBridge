import type { DxfViewer, LayerInfo } from "dxf-viewer";
import { Download, Layers, Maximize, Moon, Sun, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { linkButton } from "../components";
import { cn } from "../../../lib/cn";
import { downloadUrl, fetchFileBlob } from "../api";
import type { CuttingFile } from "../types";
import { decodeDxf } from "./decode";
import fontUrl from "./DejaVuSans.ttf?url";

type Layer = LayerInfo & { on: boolean };

// Converted DWGs per file id: reopening a drawing should not run the wasm again.
const BG_DARK = "#0b1220";
const BG_LIGHT = "#f8fafc";
const dxfCache = new Map<string, string>();

export function CadViewer({ file, onClose, className, fullscreen }: { file: CuttingFile; onClose?: () => void; className?: string; fullscreen?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const viewer = useRef<DxfViewer | null>(null);
  const [state, setState] = useState<"loading" | "converting" | "ready" | "error">("loading");
  const [dark, setDark] = useState(true);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [layersOpen, setLayersOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const abort = new AbortController();
    let blobUrl = "";
    setState("loading");
    setLayers([]);
    (async () => {
      try {
        const blob = await fetchFileBlob(file.id, undefined, abort.signal);
        if (cancelled) return;
        let dxf: Blob;
        if (file.kind === "dwg") {
          let text = dxfCache.get(file.id);
          if (!text) {
            setState("converting");
            const { dwgToDxf } = await import("./dwg");
            if (cancelled) return;
            text = await dwgToDxf(await blob.arrayBuffer());
            dxfCache.set(file.id, text);
            if (dxfCache.size > 3) dxfCache.delete(dxfCache.keys().next().value!);
          }
          dxf = new Blob([text], { type: "application/dxf" });
        } else dxf = new Blob([decodeDxf(await blob.arrayBuffer())], { type: "application/dxf" });
        if (cancelled || !box.current) return;
        blobUrl = URL.createObjectURL(dxf);
        const [{ DxfViewer: Viewer }, three] = await Promise.all([import("dxf-viewer"), import("three")]);
        if (cancelled || !box.current) return;
        const instance = new Viewer(box.current, { clearColor: new three.Color(dark ? BG_DARK : BG_LIGHT), autoResize: true, colorCorrection: true });
        viewer.current = instance;
        // Browser zoom changes devicePixelRatio; the viewer only reads it once, so the drawing would turn blurry.
        instance.Subscribe("resized", () => instance.GetRenderer()?.setPixelRatio(window.devicePixelRatio));
        await instance.Load({ url: blobUrl, fonts: [fontUrl] });
        if (cancelled) return;
        setLayers([...instance.GetLayers(true)].map((layer) => ({ ...layer, on: layer.visible })));
        setState("ready");
      } catch {
        if (!cancelled) setState("error");
      }
    })();
    return () => {
      cancelled = true;
      abort.abort();
      viewer.current?.GetRenderer()?.forceContextLoss();
      viewer.current?.Destroy();
      viewer.current = null;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
    // dark is applied live below; reloading the drawing for a background change would be wasteful
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id, file.kind]);

  useEffect(() => {
    if (state === "ready") viewer.current?.SetClearColor(dark ? BG_DARK : BG_LIGHT);
  }, [dark, state]);

  const fit = () => {
    const v = viewer.current;
    const b = v?.GetBounds();
    const o = v?.GetOrigin();
    if (v && b && o) v.FitView(b.minX - o.x, b.maxX - o.x, b.minY - o.y, b.maxY - o.y);
  };

  useEffect(() => {
    if (!onClose) return;
    const key = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  const toggleLayer = (name: string) => {
    setLayers((list) => list.map((layer) => {
      if (layer.name !== name) return layer;
      viewer.current?.ShowLayer(name, !layer.on);
      return { ...layer, on: !layer.on };
    }));
  };
  const tool = "inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-white/15 bg-black/45 px-3 text-sm font-semibold text-white transition hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

  return (
    <div className={cn("relative overflow-hidden rounded-xl border border-border bg-[#0b1220]", className)}>
      {/* dxf-viewer sets position:relative on its container, so the container must not be the absolute layer itself: it would collapse to 0 height and later resizes would be ignored. */}
      <div className="absolute inset-0"><div ref={box} className={cn("h-full w-full", dark ? "bg-[#0b1220]" : "bg-slate-50")} /></div>
      {state === "ready" && (
        <div className="absolute right-3 top-3 z-10 flex gap-2">
          <button className={tool} onClick={fit} aria-label="Vừa khung"><Maximize className="h-4 w-4" /><span className="hidden sm:inline">Vừa khung</span></button>
          <button className={tool} onClick={() => setDark((value) => !value)} aria-label={dark ? "Nền sáng" : "Nền tối"}>{dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</button>
          {layers.length > 1 && <button className={tool} onClick={() => setLayersOpen((value) => !value)} aria-expanded={layersOpen} aria-label="Lớp"><Layers className="h-4 w-4" /><span className="hidden sm:inline">Lớp</span></button>}
          {!fullscreen && <a className={tool} href={downloadUrl(file.id)} aria-label="Tải về"><Download className="h-4 w-4" /><span className="hidden sm:inline">Tải về</span></a>}
          {onClose && <button className={tool} onClick={onClose} aria-label="Đóng"><X className="h-4 w-4" /></button>}
        </div>
      )}
      {layersOpen && state === "ready" && (
        <ul className="app-scrollbar absolute right-3 top-16 z-10 max-h-[60%] w-60 space-y-0.5 overflow-auto rounded-xl border border-white/15 bg-black/70 p-2 text-sm text-white">
          {layers.map((layer) => (
            <li key={layer.name}>
              <label className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-white/10">
                <input type="checkbox" checked={layer.on} onChange={() => toggleLayer(layer.name)} className="h-4 w-4 accent-sky-400" />
                <span className="truncate">{layer.displayName || layer.name}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {(state === "loading" || state === "converting") && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 text-sm font-medium text-white/80">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-sky-400" />
          {state === "converting" ? "Đang chuyển DWG…" : "Đang mở bản vẽ…"}
        </div>
      )}
      {state === "error" && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 p-6 text-center text-white">
          <TriangleAlert className="h-9 w-9 text-amber-400" />
          <p className="max-w-sm text-sm leading-relaxed">Không xem trước được tệp này — hãy tải về và mở bằng CAD.</p>
          <div className="flex gap-2">
            <a href={downloadUrl(file.id)} className={linkButton.primary}><Download className="h-4 w-4" />Tải về</a>
            {onClose && <button type="button" className={linkButton.secondary} onClick={onClose}>Đóng</button>}
          </div>
        </div>
      )}
    </div>
  );
}
