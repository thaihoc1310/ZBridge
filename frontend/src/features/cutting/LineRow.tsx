import { CheckCircle2, Check, ChevronDown, Hand, Lock, RotateCcw, Undo2, UserMinus, UserPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { useSession } from "../../lib/session";
import { useWorkers } from "./api";
import { MaterialDot, useNow } from "./components";
import { formatDayTime, formatMm, formatTime } from "./format";
import { materialColor } from "./materials";
import type { CuttingLine, OrderStatus, Worker } from "./types";

export type LineHandlers = {
  claim: (line: CuttingLine) => void;
  complete: (line: CuttingLine) => void;
  release: (line: CuttingLine) => void;
  reopen: (line: CuttingLine) => void;
  unassign: (line: CuttingLine) => void;
  assign: (line: CuttingLine, worker: Worker) => void;
  markOpen: (line: CuttingLine) => void;
};

const ITEM = "flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:opacity-50";

/** What each side may do to one việc; the "Thao tác" menu lists only these. */
type Can = { claim: boolean; finish: boolean; undo: boolean; engineer: boolean };

/** One "Thao tác" menu for cutter and engineer. The worker list flies out left on hover devices and opens inline on touch. */
function LineMenu({ line, disabled, handlers, can }: { line: CuttingLine; disabled: boolean; handlers: LineHandlers; can: Can }) {
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const workers = useWorkers(open && can.engineer && line.status === "OPEN");
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => !box.current?.contains(event.target as Node) && setOpen(false);
    const esc = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); button.current?.focus(); } };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", away); window.removeEventListener("keydown", esc); };
  }, [open]);
  const pick = (run: () => void) => () => { setOpen(false); setSub(false); run(); };
  return (
    <div ref={box} className="relative">
      <Button ref={button} variant="secondary" className="min-h-12" disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Thao tác<ChevronDown className={cn("h-4 w-4 transition", open && "rotate-180")} />
      </Button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-30 mt-1 w-60 max-w-[calc(100vw-3rem)] rounded-xl sm:left-auto sm:right-0 border border-border bg-popover p-1 shadow-lg">
          {can.claim && <button type="button" role="menuitem" className={ITEM} onClick={pick(() => handlers.claim(line))}><Hand className="h-4 w-4" />Nhận việc</button>}
          {can.finish && <button type="button" role="menuitem" className={cn(ITEM, "text-success-fg")} onClick={pick(() => handlers.complete(line))}><CheckCircle2 className="h-4 w-4" />Xong</button>}
          {can.finish && <button type="button" role="menuitem" className={ITEM} onClick={pick(() => handlers.release(line))}><Undo2 className="h-4 w-4" />Trả việc</button>}
          {can.undo && <button type="button" role="menuitem" className={ITEM} onClick={pick(() => handlers.reopen(line))}><Undo2 className="h-4 w-4" />Hoàn tác Xong</button>}
          {can.engineer && line.status === "OPEN" && (
            <div className="group/sub relative">
              <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={sub} className={ITEM} onClick={() => setSub((v) => !v)}>
                <UserPlus className="h-4 w-4" />Giao cho thợ<ChevronDown className={cn("ml-auto h-4 w-4 transition", sub && "rotate-180", "[@media(hover:hover)_and_(min-width:640px)]:-rotate-90")} />
              </button>
              <div className={cn("[@media(hover:hover)_and_(min-width:640px)]:absolute [@media(hover:hover)_and_(min-width:640px)]:right-full [@media(hover:hover)_and_(min-width:640px)]:top-0 [@media(hover:hover)_and_(min-width:640px)]:pr-1.5", sub ? "block" : "hidden [@media(hover:hover)_and_(min-width:640px)]:group-hover/sub:block [@media(hover:hover)_and_(min-width:640px)]:group-focus-within/sub:block")}>
                <div role="menu" aria-label="Giao cho thợ" className="app-scrollbar max-h-64 w-60 overflow-y-auto p-1 [@media(hover:hover)_and_(min-width:640px)]:rounded-xl [@media(hover:hover)_and_(min-width:640px)]:border [@media(hover:hover)_and_(min-width:640px)]:border-border [@media(hover:hover)_and_(min-width:640px)]:bg-popover [@media(hover:hover)_and_(min-width:640px)]:shadow-lg">
                  {workers.isLoading && <p className="px-3 py-2 text-sm text-muted-foreground">Đang tải…</p>}
                  {workers.isError && <p className="px-3 py-2 text-sm text-danger-fg">Không tải được danh sách thợ.</p>}
                  {workers.data?.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">Chưa có tài khoản thợ.</p>}
                  {[...(workers.data ?? [])].sort((x, y) => x.name.localeCompare(y.name, "vi", { numeric: true })).map((worker) => (
                    <button key={worker.id} type="button" role="menuitem" className={cn(ITEM, "flex-col !items-start gap-0 py-1.5")} onClick={pick(() => handlers.assign(line, worker))}>
                      <span className="truncate">{worker.name}</span>
                      <span className="text-xs font-normal text-muted-foreground">{worker.holding ? `đang giữ ${worker.holding} việc` : "đang rảnh"}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
          {can.engineer && line.status === "CLAIMED" && <button type="button" role="menuitem" className={cn(ITEM, "text-danger-fg")} onClick={pick(() => handlers.unassign(line))}><UserMinus className="h-4 w-4" />Gỡ người nhận</button>}
          {can.engineer && line.status === "DONE" && <button type="button" role="menuitem" className={ITEM} onClick={pick(() => handlers.markOpen(line))}><RotateCcw className="h-4 w-4" />Đánh dấu chưa xong</button>}
        </div>
      )}
    </div>
  );
}

type Props = {
  line: CuttingLine; orderStatus: OrderStatus; canWork: boolean; canWrite: boolean; blocked: boolean;
  pending: boolean; dim: boolean; match: boolean; handlers: LineHandlers;
};

export function LineRow({ line, orderStatus, canWork, canWrite, blocked, pending, dim, match, handlers }: Props) {
  const open = orderStatus === "OPEN";
  const lock = blocked || pending;
  const done = line.status === "DONE";
  const now = useNow();
  const me = useSession().id;
  const canUndo = done && !!line.completed_at && now - new Date(line.completed_at).getTime() < 15 * 60_000; // server refuses after 15 min
  const can: Can = {
    claim: open && canWork && line.status === "OPEN",
    finish: open && canWork && line.status === "CLAIMED" && line.mine,
    undo: canUndo && canWork && line.mine && line.completed_by?.id === me && orderStatus !== "RECALLED",
    engineer: canWrite && orderStatus !== "RECALLED",
  };
  return (
    <li
      className={cn(
        // While its menu is open: undim (the menu would be see-through) and lift the row over the rows after it.
        "relative grid gap-x-5 gap-y-3 rounded-xl has-[[role=menu]]:z-20 has-[[role=menu]]:opacity-100 border bg-card py-4 pl-6 pr-4 transition sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center",
        match ? "border-accent/60 bg-accent-soft/40" : "border-border",
        dim && "opacity-60",
        line.mine && line.status === "CLAIMED" && "border-accent ring-2 ring-accent/30",
      )}
    >
      <span className="absolute inset-y-0 left-0 w-2 rounded-l-[11px]" style={{ background: materialColor(line.material_name) }} aria-hidden />
      <div className="min-w-0">
        <div className={cn("flex flex-wrap items-baseline gap-x-4 gap-y-1 text-2xl font-semibold leading-tight tabular-nums", done && "text-muted-foreground")}>
          <span className="text-sm font-medium text-muted-foreground">#{line.no}</span>
          <span className="inline-flex min-w-0 items-center gap-2"><MaterialDot name={line.material_name} className="h-3.5 w-3.5" /><span className="break-words">{line.material_name}</span></span>
          <span className="font-semibold tabular-nums">{formatMm(line.thickness_mm)}</span>
          <span>× {line.quantity}</span>
        </div>
        {line.note && <p className="mt-1.5 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground/80">{line.note}</p>}
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          {line.status === "OPEN" && <span className="font-medium">Chưa ai nhận</span>}
          {line.status === "CLAIMED" && <span className="font-medium text-warning-fg">{line.mine ? "Bạn đang cắt" : `${line.claimed_by?.name ?? "Có người"} đang cắt`}{line.claimed_at && ` · nhận ${formatDayTime(line.claimed_at).slice(0, 5) === formatDayTime(new Date().toISOString()).slice(0, 5) ? formatTime(line.claimed_at) : formatDayTime(line.claimed_at)}`}</span>}
          {done && <span className="inline-flex items-center gap-1 font-semibold text-success-fg"><Check className="h-4 w-4" />Xong · {(line.completed_by ?? line.claimed_by)?.name ?? ""}{line.completed_at && ` · ${formatTime(line.completed_at)}`}</span>}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        {orderStatus === "RECALLED" && line.status === "CLAIMED" && <span className="inline-flex items-center gap-1.5 text-sm font-medium text-danger-fg"><Lock className="h-4 w-4" />Đã dừng</span>}
        {(can.claim || can.finish || can.undo || can.engineer) && <LineMenu line={line} disabled={lock} handlers={handlers} can={can} />}
      </div>
    </li>
  );
}
