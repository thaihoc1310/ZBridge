import { CircleAlert, Eye, File as FileIcon, RotateCw, UploadCloud, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "../../../lib/cn";
import { errorText, uploadCuttingFile } from "../api";
import { formatBytes } from "../format";
import type { CuttingFile } from "../types";

const MAX_BYTES = 50 * 1024 * 1024;
export type Upload = { key: string; name: string; size: number; progress: number; status: "uploading" | "done" | "error"; error?: string; remote?: CuttingFile; file?: File };

export function useUploads(initial: CuttingFile[], onAdded: (key: string, file: File) => void) {
  const [uploads, setUploads] = useState<Upload[]>(() => initial.map((file) => ({ key: file.id, name: file.name, size: file.size_bytes, progress: 1, status: "done", remote: file })));
  const aborts = useRef(new Map<string, () => void>());
  useEffect(() => { const jobs = aborts.current; return () => jobs.forEach((abort) => abort()); }, []);
  const patch = useCallback((key: string, changes: Partial<Upload>) => setUploads((list) => list.map((item) => (item.key === key ? { ...item, ...changes } : item))), []);

  const start = useCallback((key: string, file: File) => {
    if (file.size > MAX_BYTES) return patch(key, { status: "error", error: "Tệp vượt quá 50 MB." });
    patch(key, { status: "uploading", progress: 0, error: undefined });
    const job = uploadCuttingFile(file, (progress) => patch(key, { progress }));
    aborts.current.set(key, job.abort);
    job.promise
      .then((remote) => { patch(key, { status: "done", progress: 1, remote }); if (/\.(dxf|dwg)$/i.test(file.name)) onAdded(key, file); })
      .catch((error) => error?.code !== "ABORTED" && patch(key, { status: "error", error: errorText(error) }))
      .finally(() => aborts.current.delete(key));
  }, [patch, onAdded]);

  const add = useCallback((files: File[]) => {
    const items = files.map((file) => ({ key: crypto.randomUUID(), file }));
    setUploads((list) => [...list, ...items.map(({ key, file }) => ({ key, file, name: file.name, size: file.size, progress: 0, status: "uploading" as const }))]);
    items.forEach(({ key, file }) => start(key, file));
  }, [start]);

  const remove = useCallback((key: string) => { aborts.current.get(key)?.(); setUploads((list) => list.filter((item) => item.key !== key)); }, []);
  const retry = useCallback((key: string) => { const item = uploads.find((entry) => entry.key === key); if (item?.file) start(key, item.file); }, [uploads, start]);
  return { uploads, add, remove, retry, uploading: uploads.some((item) => item.status === "uploading"), failed: uploads.some((item) => item.status === "error") };
}

export function UploadZone({ uploads, onAdd, onRemove, onRetry, onView, disabled }: {
  uploads: Upload[]; onAdd: (files: File[]) => void; onRemove: (key: string) => void; onRetry: (key: string) => void; onView?: (file: CuttingFile) => void; disabled?: boolean;
}) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div>
      {!disabled && (
        <div
          onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(event) => { event.preventDefault(); setOver(false); onAdd([...event.dataTransfer.files]); }}
          className={cn("flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-7 text-center transition", over ? "border-accent bg-accent-soft" : "border-border bg-muted/30")}
        >
          <UploadCloud className="h-8 w-8 text-accent" />
          <p className="text-sm font-medium">Kéo thả bản vẽ vào đây (DXF, DWG, PDF, ảnh…)</p>
          <button type="button" onClick={() => input.current?.click()} className="min-h-11 rounded-xl border border-border bg-card px-5 text-sm font-semibold hover:border-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Chọn tệp</button>
          <input ref={input} type="file" multiple hidden onChange={(event) => { onAdd([...(event.target.files ?? [])]); event.target.value = ""; }} />
        </div>
      )}
      <ul className="mt-3 space-y-2">
        {uploads.map((item) => (
          <li key={item.key} className="animate-row-in rounded-xl border border-border bg-card p-2.5 motion-reduce:animate-none">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted text-accent"><FileIcon className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold" title={item.name}>{item.name}</p>
                <p className={cn("text-xs", item.status === "error" ? "font-medium text-danger-fg" : "text-muted-foreground")}>
                  {item.status === "error" ? <><CircleAlert className="mr-1 inline h-3.5 w-3.5" />{item.error}</> : item.status === "uploading" ? `Đang tải lên ${Math.round(item.progress * 100)}%` : formatBytes(item.size)}
                </p>
              </div>
              {onView && item.remote && item.remote.kind !== "other" && <button type="button" onClick={() => onView(item.remote!)} className="flex min-h-11 items-center gap-1.5 rounded-xl border border-border px-3 text-sm font-semibold hover:border-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><Eye className="h-4 w-4" />Xem</button>}
              {item.status === "error" && item.file && item.file.size <= MAX_BYTES && <button type="button" onClick={() => onRetry(item.key)} className="flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-accent hover:bg-muted"><RotateCw className="h-4 w-4" />Thử lại</button>}
              {!disabled && <button type="button" onClick={() => onRemove(item.key)} aria-label={`Bỏ ${item.name}`} className="flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-danger-fg"><X className="h-4 w-4" /></button>}
            </div>
            {item.status === "uploading" && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-accent transition-[width]" style={{ width: `${item.progress * 100}%` }} /></div>}
          </li>
        ))}
      </ul>
    </div>
  );
}
