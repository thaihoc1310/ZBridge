import { Download, Eye, File as FileIcon, FileImage, FileText, Maximize2, Minimize2, PencilRuler } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { PERMISSIONS } from "../../lib/permissions";
import { usePermissions } from "../../lib/session";
import { downloadUrl, fetchFileBlob, useStopRequests } from "./api";
import { linkButton } from "./components";
import { formatBytes } from "./format";
import type { CuttingFile, FileKind } from "./types";

const CadViewer = lazy(() => import("./cad/CadViewer").then((m) => ({ default: m.CadViewer })));
const AUTO_PREVIEW_MAX = 5 * 1024 * 1024;
const ICONS: Record<FileKind, typeof FileIcon> = { dxf: PencilRuler, dwg: PencilRuler, pdf: FileText, image: FileImage, other: FileIcon };
const isCad = (file: CuttingFile) => file.kind === "dxf" || file.kind === "dwg";

const Loading = () => <div className="flex h-full items-center justify-center text-sm text-white/70">Đang mở bản vẽ…</div>;

function BlobView({ file }: { file: CuttingFile }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let made = "";
    let cancelled = false;
    fetchFileBlob(file.id, file.kind === "pdf" ? "application/pdf" : undefined)
      .then((blob) => { if (!cancelled) { made = URL.createObjectURL(blob); setUrl(made); } })
      .catch(() => !cancelled && setFailed(true));
    return () => { cancelled = true; if (made) URL.revokeObjectURL(made); };
  }, [file.id, file.kind]);
  if (failed) return <p className="p-8 text-center text-white">Không xem trước được tệp này — hãy tải về.</p>;
  if (!url) return <Loading />;
  return file.kind === "pdf"
    ? <iframe src={url} title={file.name} className="h-full w-full bg-white" />
    : <img src={url} alt={file.name} className="h-full w-full object-contain" />;
}

export function FileOverlay({ code, file, onClose }: { code?: string; file: CuttingFile; onClose: () => void }) {
  const closeBtn = useRef<HTMLButtonElement>(null);
  const stops = useStopRequests(usePermissions().can(PERMISSIONS.cuttingWork)).data?.length ?? 0;
  const stopsAtOpen = useRef(stops);
  // The overlay covers the stop banners: a new recall closes it so the cutter sees the banner.
  useEffect(() => { if (stops > stopsAtOpen.current) onClose(); else stopsAtOpen.current = stops; }, [stops, onClose]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeBtn.current?.focus();
    return () => before?.focus?.();
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  // Portal: the sticky files column is its own stacking context, so inline the app header would cover the close bar.
  return createPortal(
    <div className="fixed inset-0 z-[60] flex flex-col bg-slate-950" role="dialog" aria-modal="true" aria-label={file.name}>
      <div className="flex min-h-14 items-center gap-3 border-b border-white/10 px-4 text-white">
        {code && <span className="font-mono text-sm text-white/70">{code}</span>}
        <span className="min-w-0 flex-1 truncate font-semibold">{file.name}</span>
        <a href={downloadUrl(file.id)} className="inline-flex h-11 items-center gap-2 rounded-xl px-3 text-sm font-semibold hover:bg-white/10" aria-label="Tải về"><Download className="h-4 w-4" /><span className="hidden sm:inline">Tải về</span></a>
        <button ref={closeBtn} type="button" onClick={onClose} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 px-3 text-sm font-semibold hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label="Thu nhỏ"><Minimize2 className="h-4 w-4" /><span className="hidden sm:inline">Thu nhỏ</span></button>
      </div>
      <div className="min-h-0 flex-1">
        {isCad(file)
          ? <Suspense fallback={<Loading />}><CadViewer file={file} fullscreen className="h-full rounded-none border-0" /></Suspense>
          : <BlobView file={file} />}
      </div>
    </div>,
    document.body,
  );
}

export function FilesPanel({ code, files }: { code: string; files: CuttingFile[] }) {
  const firstCad = files.find((file) => isCad(file) && file.size_bytes <= AUTO_PREVIEW_MAX);
  const [previewId, setPreviewId] = useState<string | null>(firstCad?.id ?? null);
  const [overlay, setOverlay] = useState<CuttingFile | null>(null);
  const closeOverlay = useCallback(() => setOverlay(null), []);
  const preview = files.find((file) => file.id === previewId) ?? firstCad ?? null;

  // One previewed drawing (the usual case): its name sits in the header and the viewer toolbar has download, so no list row.
  const single = files.length === 1 && preview;

  return (
    <section className="card p-4 sm:p-5">
      <div className="mb-3 flex items-baseline gap-3">
        <h3 className="shrink-0 text-base font-semibold">Bản vẽ{files.length > 1 && <span className="ml-1.5 text-sm font-medium text-muted-foreground">({files.length} tệp)</span>}</h3>
        {single && <p className="min-w-0 flex-1 truncate text-right text-sm text-muted-foreground" title={preview.name}><span className="font-semibold text-foreground">{preview.name}</span> · {formatBytes(preview.size_bytes)}</p>}
      </div>
      {files.length === 0 && <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Phiếu này chưa có bản vẽ.</p>}
      {!single && files.length > 0 && (
        <ul className="mb-3 space-y-2">
          {files.map((file) => {
            const Icon = ICONS[file.kind];
            const viewable = file.kind !== "other";
            return (
              <li key={file.id} className={cn("flex flex-wrap items-center gap-3 rounded-xl border border-border p-2.5", preview?.id === file.id && "border-accent/50 bg-accent-soft/40")}>
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted text-accent"><Icon className="h-5 w-5" /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold" title={file.name}>{file.name}</p>
                  <p className="text-xs text-muted-foreground">{formatBytes(file.size_bytes)}</p>
                </div>
                {viewable && (
                  <Button variant="secondary" className="min-h-11" onClick={() => (isCad(file) ? setPreviewId(file.id) : setOverlay(file))}>
                    <Eye className="h-4 w-4" />{isCad(file) && file.size_bytes > AUTO_PREVIEW_MAX && preview?.id !== file.id ? "Xem bản vẽ" : "Xem"}
                  </Button>
                )}
                <a href={downloadUrl(file.id)} className={linkButton.ghost}><Download className="h-4 w-4" />Tải về</a>
              </li>
            );
          })}
        </ul>
      )}
      {preview ? (
        <div className="relative">
          <Suspense fallback={<div className="aspect-video max-h-[420px] w-full rounded-xl bg-[#0b1220] portrait:aspect-[4/3] portrait:max-h-[60vh] xl:aspect-[4/3] xl:max-h-[calc(100vh-20rem)]"><Loading /></div>}>
            <CadViewer key={preview.id} file={preview} className="aspect-video max-h-[420px] w-full portrait:aspect-[4/3] portrait:max-h-[60vh] xl:aspect-[4/3] xl:max-h-[calc(100vh-20rem)]" />
          </Suspense>
          <button type="button" onClick={() => setOverlay(preview)} className="absolute bottom-3 right-3 inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-black/55 px-3 text-sm font-semibold text-white hover:bg-black/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <Maximize2 className="h-4 w-4" />Phóng to
          </button>
        </div>
      ) : null}
      {overlay && <FileOverlay code={code} file={overlay} onClose={closeOverlay} />}
    </section>
  );
}
