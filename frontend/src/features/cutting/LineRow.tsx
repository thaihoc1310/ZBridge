import { Check, Lock, Undo2 } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { MaterialDot, useNow } from "./components";
import { formatDayTime, formatMm, formatTime } from "./format";
import { materialColor } from "./materials";
import type { CuttingLine, OrderStatus } from "./types";

export type LineHandlers = {
  claim: (line: CuttingLine) => void;
  complete: (line: CuttingLine) => void;
  release: (line: CuttingLine) => void;
  reopen: (line: CuttingLine) => void;
  unassign: (line: CuttingLine) => void;
};

type Props = {
  line: CuttingLine; orderStatus: OrderStatus; canWork: boolean; canWrite: boolean; blocked: boolean;
  pending: boolean; dim: boolean; match: boolean; handlers: LineHandlers;
};

export function LineRow({ line, orderStatus, canWork, canWrite, blocked, pending, dim, match, handlers }: Props) {
  const open = orderStatus === "OPEN";
  const lock = blocked || pending;
  const done = line.status === "DONE";
  const now = useNow();
  const canUndo = done && !!line.completed_at && now - new Date(line.completed_at).getTime() < 15 * 60_000; // server refuses after 15 min
  return (
    <li
      className={cn(
        "relative grid gap-x-5 gap-y-3 overflow-hidden rounded-xl border bg-card py-4 pl-6 pr-4 transition sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center",
        match ? "border-accent/60 bg-accent-soft/40" : "border-border",
        dim && "opacity-60",
        line.mine && line.status === "CLAIMED" && "border-accent ring-2 ring-accent/30",
      )}
    >
      <span className="absolute inset-y-0 left-0 w-2" style={{ background: materialColor(line.material_name) }} aria-hidden />
      <div className="min-w-0">
        <div className={cn("flex flex-wrap items-baseline gap-x-4 gap-y-1 text-2xl font-semibold leading-tight tabular-nums", done && "text-muted-foreground")}>
          <span className="text-sm font-medium text-muted-foreground">#{line.no}</span>
          <span className="inline-flex min-w-0 items-center gap-2"><MaterialDot name={line.material_name} className="h-3.5 w-3.5" /><span className="break-words">{line.material_name}</span></span>
          <span className="font-semibold tabular-nums">{formatMm(line.thickness_mm)}</span>
          <span>× {line.quantity} <span className="text-base font-medium text-muted-foreground">hình</span></span>
        </div>
        {line.note && <p className="mt-1.5 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground/80">{line.note}</p>}
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          {line.status === "OPEN" && <span className="font-medium">Chưa ai nhận</span>}
          {line.status === "CLAIMED" && <span className="font-medium text-warning-fg">{line.mine ? "Bạn đang cắt" : `${line.claimed_by?.name ?? "Có người"} đang cắt`}{line.claimed_at && ` · nhận ${formatDayTime(line.claimed_at).slice(0, 5) === formatDayTime(new Date().toISOString()).slice(0, 5) ? formatTime(line.claimed_at) : formatDayTime(line.claimed_at)}`}</span>}
          {done && <span className="inline-flex items-center gap-1 font-semibold text-success-fg"><Check className="h-4 w-4" />Xong · {line.claimed_by?.name ?? ""}{line.completed_at && ` · ${formatTime(line.completed_at)}`}</span>}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        {open && canWork && line.status === "OPEN" && <Button className="min-h-12 flex-1 px-8 text-base sm:flex-none" disabled={lock} loading={pending} onClick={() => handlers.claim(line)}>Nhận</Button>}
        {open && canWork && line.status === "CLAIMED" && line.mine && (
          <>
            <Button variant="secondary" className="min-h-12 px-5" disabled={lock} onClick={() => handlers.release(line)}>Trả</Button>
            <button type="button" disabled={lock} onClick={() => handlers.complete(line)}
              className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-8 text-base font-semibold text-white transition hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50 sm:flex-none">
              <Check className="h-5 w-5" />Xong
            </button>
          </>
        )}
        {open && canWrite && line.status === "CLAIMED" && !line.mine && (
          <Button variant="ghost" className="min-h-12 text-danger-fg" disabled={lock} onClick={() => handlers.unassign(line)}>Gỡ người nhận</Button>
        )}
        {canUndo && line.mine && orderStatus !== "RECALLED" && canWork && (
          <Button variant="ghost" className="min-h-12" disabled={lock} onClick={() => handlers.reopen(line)}><Undo2 className="h-4 w-4" />Hoàn tác</Button>
        )}
        {orderStatus === "RECALLED" && line.status === "CLAIMED" && <span className="inline-flex items-center gap-1.5 text-sm font-medium text-danger-fg"><Lock className="h-4 w-4" />Đã dừng</span>}
      </div>
    </li>
  );
}
