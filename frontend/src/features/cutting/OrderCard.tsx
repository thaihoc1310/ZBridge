import { Check, HandMetal, StickyNote } from "lucide-react";
import { cn } from "../../lib/cn";
import { DuePill, OrderStatusPill, PriorityPill, ProgressBar, Spec } from "./components";
import { formatDay } from "./format";
import type { CuttingOrder } from "./types";

export function OrderCard({ order, mine, onSelect }: { order: CuttingOrder; mine: number; onSelect: () => void }) {
  const shown = order.lines.slice(0, 3);
  const { lines_done, lines_total } = order.progress;
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "group relative flex h-full w-full min-w-0 flex-col items-stretch justify-start rounded-xl border bg-card px-4 py-3.5 text-left shadow-card transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
        mine > 0 ? "border-accent" : "border-border hover:border-accent/50 hover:bg-accent-soft/30",
      )}
    >
      <div className="flex items-center gap-2">
        <span className="font-mono text-sm font-medium text-muted-foreground">{order.code}</span>
        <PriorityPill priority={order.priority} />
        <span className="ml-auto" />
        {order.status === "OPEN" ? <DuePill order={order} /> : <OrderStatusPill status={order.status} />}
      </div>
      <p className="mt-1 flex min-w-0 items-baseline gap-2 text-base font-semibold leading-snug text-foreground">
        <span className="min-w-0 truncate">{order.customer.name}</span>
        <span className="shrink-0 text-sm font-normal tabular-nums text-muted-foreground">{formatDay(order.ordered_on)}</span>
      </p>
      {order.note && <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground"><StickyNote className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{order.note}</span></p>}
      <ul className="mt-2 space-y-1 text-base font-medium">
        {shown.map((line) => (
          <li key={line.id} className="flex items-center gap-2">
            <Spec line={line} className={cn(line.status === "DONE" && "text-muted-foreground line-through decoration-1")} />
            {line.status === "DONE" && <Check className="h-4 w-4 shrink-0 text-success-fg" aria-label="Xong" />}
            {line.status === "CLAIMED" && <span className="ml-auto shrink-0 truncate rounded-full bg-warning-bg px-2 py-0.5 text-xs font-semibold text-warning-fg">{line.mine ? "Bạn" : line.claimed_by?.name ?? "Có người"} đang cắt</span>}
          </li>
        ))}
        {order.lines.length > shown.length && <li className="text-sm text-muted-foreground">+{order.lines.length - shown.length} việc</li>}
      </ul>
      <div className="mt-auto flex items-center gap-3 pt-3">
        <ProgressBar done={lines_done} total={lines_total} className="flex-1" />
        <span className="text-xs font-medium tabular-nums text-muted-foreground">{lines_done}/{lines_total} việc xong</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 empty:hidden [&:not(:empty)]:mt-2.5">
        {mine > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft px-2.5 py-1 text-xs font-semibold text-accent">
            <HandMetal className="h-3.5 w-3.5" />Bạn đang giữ {mine} việc
          </span>
        )}
      </div>
    </button>
  );
}
