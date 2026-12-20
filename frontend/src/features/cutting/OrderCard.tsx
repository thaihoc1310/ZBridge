import { HandMetal } from "lucide-react";
import { cn } from "../../lib/cn";
import { DuePill, OrderStatusPill, ProgressBar, Spec } from "./components";
import type { CuttingOrder } from "./types";

export function OrderCard({ order, selected, onSelect }: { order: CuttingOrder; selected: boolean; onSelect: () => void }) {
  const shown = order.lines.slice(0, 3);
  const mineCount = order.lines.filter((line) => line.mine && line.status === "CLAIMED").length * Number(order.status !== "RECALLED");
  const { lines_done, lines_total } = order.progress;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "group relative flex h-full w-full flex-col items-stretch justify-start rounded-2xl border bg-card p-4 text-left shadow-card transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent",
        selected ? "border-accent ring-2 ring-accent/30" : "border-border hover:border-accent/40",
      )}
    >
      {selected && <span className="absolute inset-y-3 left-0 w-1 rounded-r-full bg-accent" aria-hidden />}
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-sm font-medium text-muted-foreground">{order.code}</span>
        <OrderStatusPill status={order.status} />
      </div>
      <p className="mt-1.5 truncate text-lg font-semibold leading-snug text-foreground">{order.customer.name}</p>
      <ul className="mt-3 space-y-1.5 text-[15px] font-medium">
        {shown.map((line) => (
          <li key={line.id} className={cn("flex items-center", line.status === "DONE" && "text-muted-foreground line-through decoration-1")}>
            <Spec line={line} />
          </li>
        ))}
        {order.lines.length > shown.length && <li className="text-sm text-muted-foreground">+{order.lines.length - shown.length} việc</li>}
      </ul>
      <div className="mt-3 flex items-center gap-3">
        <ProgressBar done={lines_done} total={lines_total} className="flex-1" />
        <span className="text-xs font-medium tabular-nums text-muted-foreground">{lines_done}/{lines_total} việc xong</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <DuePill order={order} />
        {mineCount > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-2.5 py-1 text-xs font-semibold text-white">
            <HandMetal className="h-3.5 w-3.5" />Bạn đang giữ {mineCount} việc
          </span>
        )}
      </div>
    </button>
  );
}
