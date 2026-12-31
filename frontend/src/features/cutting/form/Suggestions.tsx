import { LoaderCircle, Sparkles, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import type { Suggestion } from "../cad/dxfText";
import { errorText } from "../api";
import { MaterialDot } from "../components";
import { formatMm } from "../format";
import { materialKey } from "../materials";
import type { Material } from "../types";

export const suggestionKey = (item: Suggestion) => `${materialKey(item.material)}|${item.thickness}`;

/** Catalog material for a drawing's text: same key, else one whose key ends the captured text (drops stray prefixes). */
export function findMaterial(materials: Material[], name: string) {
  const key = materialKey(name);
  return materials.find((material) => materialKey(material.name) === key)
    ?? materials.filter((material) => materialKey(material.name) && key.endsWith(materialKey(material.name))).sort((a, b) => b.name.length - a.name.length)[0];
}

const EXIT_MS = 250;
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
type Row = { key: string; item: Suggestion; leaving: boolean };

/** Items found in the drawings; every việc is confirmed (Thêm) or dropped (Bỏ qua) by the user. `warnings`: what the reader could not take; `looking`: the AI is still reading a drawing. */
export function Suggestions({ items, warnings = [], looking = false, materials, canManage, onApply, onSkip, onCreateMaterial }: {
  items: Suggestion[]; warnings?: string[]; looking?: boolean; materials: Material[]; canManage: boolean; onApply: (items: Suggestion[], all: boolean) => void; onSkip: (items: Suggestion[]) => void; onCreateMaterial: (name: string) => Promise<void>;
}) {
  // Rows that were just added/skipped stay mounted while they collapse.
  const [rows, setRows] = useState<Row[]>([]);
  const [seen, setSeen] = useState<Suggestion[] | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  if (seen !== items) {
    setSeen(items);
    const now = new Map(items.map((item) => [suggestionKey(item), item]));
    const kept = rows.flatMap((row) => (now.has(row.key) ? [{ key: row.key, item: now.get(row.key)!, leaving: false }] : row.leaving ? [row] : []));
    setRows([...kept, ...items.filter((item) => !rows.some((row) => row.key === suggestionKey(item))).map((item) => ({ key: suggestionKey(item), item, leaving: false }))]);
  }
  const open = rows.some((row) => !row.leaving);
  // Warnings stay up after every row is taken: they name labels nobody has entered yet.
  const closing = rows.length > 0 && !open && !warnings.length && !looking;

  useEffect(() => {
    if (!closing && !rows.some((row) => row.leaving)) return;
    const timer = window.setTimeout(() => setRows((list) => list.filter((row) => !row.leaving)), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [closing, rows]);

  // With reduced motion there is no animationend to wait for.
  useEffect(() => { if (open && reduced()) panel.current?.scrollIntoView({ block: "nearest" }); }, [open]);

  if (!rows.length && !warnings.length && !looking) return null;
  const active = materials.filter((material) => material.is_active);
  const leave = (picked: Row[], act: (items: Suggestion[]) => void) => {
    const keys = new Set(picked.map((row) => row.key));
    setRows((list) => list.map((row) => (keys.has(row.key) ? { ...row, leaving: true } : row)));
    act(picked.map((row) => row.item));
  };
  const scrollIn = () => panel.current?.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "nearest" });
  const pending = rows.filter((row) => !row.leaving);

  return (
    <div ref={panel} onAnimationEnd={(event) => event.target === panel.current && !closing && scrollIn()}
      className={cn("scroll-mb-28 scroll-mt-24 grid grid-rows-[1fr]", closing ? "animate-panel-out motion-reduce:animate-none" : "animate-panel-in motion-reduce:animate-none")}>
      <div className="min-h-0 overflow-hidden">
        <div className="rounded-xl border border-info-border bg-info-bg p-4">
          {rows.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="flex min-w-0 flex-1 items-center gap-2 font-semibold text-info-fg"><Sparkles className="h-4 w-4 shrink-0" />Bản vẽ có {pending.length} việc gợi ý - Tham khảo</p>
              <Button disabled={!pending.length} onClick={() => leave(pending, (picked) => onApply(picked, true))}>Thêm tất cả</Button>
            </div>
          )}
          {looking && (
            <p className={cn("flex items-center gap-2 text-sm font-medium text-info-fg", rows.length > 0 && "mt-2")}>
              <LoaderCircle className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" />AI đang xem bản vẽ, chờ chút để có gợi ý…
            </p>
          )}
          <ul className={cn(rows.length > 0 && "mt-2")}>
            {rows.map((row) => {
              const { item } = row;
              const match = findMaterial(active, item.material);
              return (
                <li key={row.key} className={cn("grid transition-[grid-template-rows,opacity] duration-[250ms] ease-out motion-reduce:transition-none", row.leaving && !closing ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]")}>
                  <div className="min-h-0 overflow-hidden">
                    <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-t border-info-border/60 py-1.5">
                      <p className="flex min-w-0 flex-1 basis-56 items-center gap-2.5 text-[15px] font-medium">
                        <MaterialDot name={match?.name ?? item.material} />
                        <span className="min-w-0 truncate">{match?.name ?? item.material}</span>
                        <span className="shrink-0 font-semibold tabular-nums">{formatMm(item.thickness)}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">× {item.quantity}</span>
                        {item.ai && <span className="shrink-0 text-sm text-muted-foreground">· AI đọc</span>}
                      </p>
                      {item.warnings && <span className="text-sm text-warning-fg">{item.warnings.join(" · ")}</span>}
                      {!match && !item.warnings && (
                        <span className="text-sm text-warning-fg">
                          chưa có trong danh mục{canManage && <button type="button" disabled={creating} className="ml-2 font-semibold text-accent underline disabled:opacity-50" onClick={() => { setError(""); setCreating(true); onCreateMaterial(item.material).catch((failure) => setError(errorText(failure))).finally(() => setCreating(false)); }}>Thêm chất liệu</button>}
                        </span>
                      )}
                      <div className="ml-auto flex gap-2">
                        <Button variant="secondary" className="min-h-10" disabled={row.leaving} onClick={() => leave([row], (picked) => onApply(picked, false))}>Thêm</Button>
                        <Button variant="ghost" className="min-h-10" disabled={row.leaving} onClick={() => leave([row], onSkip)}>Bỏ qua</Button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {warnings.length > 0 && (
            <ul className={cn("space-y-1 text-sm text-warning-fg", (rows.length > 0 || looking) && "mt-2 border-t border-info-border/60 pt-2")}>
              {warnings.map((warning) => <li key={warning} className="flex gap-2"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />{warning}</li>)}
            </ul>
          )}
          {error && <p role="alert" className="mt-2 text-sm font-medium text-danger-fg">{error}</p>}
        </div>
      </div>
    </div>
  );
}
