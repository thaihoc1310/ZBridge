import { CheckCircle2, Clock3, Undo2 } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { dueBadge, formatMm } from "./format";
import { materialColor } from "./materials";
import type { CuttingOrder, OrderStatus } from "./types";

const NowContext = createContext(Date.now());
export const useNow = () => useContext(NowContext);
/** One minute-level clock for every due badge on the board. */
export function NowProvider({ children }: { children: ReactNode }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return <NowContext.Provider value={now}>{children}</NowContext.Provider>;
}

const LINK_BASE = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[.98]";
/** Same look as <Button>, for a single <Link>/<a> instead of a link wrapping a button. */
export const linkButton = {
  primary: `${LINK_BASE} bg-gradient-to-r from-accent to-accent-secondary text-white shadow-sm hover:-translate-y-0.5 hover:brightness-110 hover:shadow-accent`,
  secondary: `${LINK_BASE} border border-border bg-card text-foreground hover:-translate-y-0.5 hover:border-accent/30 hover:bg-muted/60 hover:shadow-card`,
  ghost: `${LINK_BASE} text-muted-foreground hover:bg-muted hover:text-foreground`,
};

export function MaterialDot({ name, className }: { name: string; className?: string }) {
  return <span aria-hidden className={cn("inline-block h-3 w-3 shrink-0 rounded-full ring-2 ring-card", className)} style={{ background: materialColor(name) }} />;
}

const TONES = {
  muted: "bg-muted text-muted-foreground",
  normal: "bg-info-bg text-info-fg",
  success: "bg-success-bg text-success-fg",
  warning: "bg-warning-bg text-warning-fg",
  danger: "bg-danger-bg text-danger-fg",
} as const;

export function DuePill({ order, className }: { order: Pick<CuttingOrder, "due_at" | "status" | "completed_at">; className?: string }) {
  const due = dueBadge(order, useNow());
  const Icon = due.tone === "success" ? CheckCircle2 : due.tone === "muted" ? Undo2 : Clock3;
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums", TONES[due.tone], className)}>
      {due.tone !== "muted" && <Icon className="h-3.5 w-3.5" />}
      {due.label}
    </span>
  );
}

const STATUS: Record<OrderStatus, { label: string; tone: keyof typeof TONES }> = {
  OPEN: { label: "Đang mở", tone: "normal" },
  DONE: { label: "Đã xong", tone: "success" },
  RECALLED: { label: "Đã thu hồi", tone: "danger" },
};

export function OrderStatusPill({ status }: { status: OrderStatus }) {
  const item = STATUS[status];
  return <span className={cn("inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold", TONES[item.tone])}>{item.label}</span>;
}

export function ProgressBar({ done, total, className }: { done: number; total: number; className?: string }) {
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} className={cn("h-1.5 overflow-hidden rounded-full bg-muted", className)}>
      <div className="h-full rounded-full bg-success-fg transition-[width] duration-300" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
    </div>
  );
}

/** "Inox 304 · 2 mm × 12" as one scannable unit. */
export function Spec({ line, className }: { line: { material_name: string; thickness_mm: number; quantity: number }; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2 tabular-nums", className)}>
      <MaterialDot name={line.material_name} />
      <span className="truncate">{line.material_name}</span>
      <span className="shrink-0 font-semibold tabular-nums">{formatMm(line.thickness_mm)}</span>
      <span className="shrink-0 text-muted-foreground">× {line.quantity}</span>
    </span>
  );
}

export function EmptyState({ icon: Icon, title, children }: { icon: typeof Clock3; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground"><Icon className="h-6 w-6" /></span>
      <p className="font-semibold text-foreground">{title}</p>
      {children}
    </div>
  );
}
