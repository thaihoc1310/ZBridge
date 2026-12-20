import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, queryString } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { formatDate } from "../../lib/format";
import { PERMISSIONS } from "../../lib/permissions";
import { usePermissions } from "../../lib/session";
import { DuePill, MaterialDot, NowProvider } from "./components";
import { formatMm } from "./format";
import type { CuttingOrder, OrderList, Tab } from "./types";

const PAGE = 10;
const TABS: { id: Exclude<Tab, "mine">; label: string }[] = [{ id: "open", label: "Đang mở" }, { id: "done", label: "Đã xong" }, { id: "recalled", label: "Thu hồi" }];
const EMPTY: Record<string, string> = { open: "Chưa có phiếu cắt đang mở", done: "Chưa có phiếu nào đã xong", recalled: "Chưa có phiếu nào bị thu hồi" };

const useList = (customerId: string, tab: Tab, page: number, size: number) =>
  useQuery({
    queryKey: ["cutting", "customer-orders", customerId, tab, page, size],
    queryFn: () => api<OrderList>(`/cutting/orders${queryString({ tab, customer_id: customerId, page, page_size: size })}`),
    placeholderData: (previous) => previous,
  });

function Row({ order }: { order: CuttingOrder }) {
  const shown = order.lines.slice(0, 2);
  const extra = order.lines.length - shown.length;
  const { lines_done, lines_total } = order.progress;
  return (
    <li>
      <Link to={`/cutting?order=${order.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border p-3.5 transition hover:border-accent/40 hover:bg-muted/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <span className="font-mono text-sm font-semibold text-accent">{order.code}</span>
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium">
          {shown.map((line) => <span key={line.id} className="inline-flex items-center gap-1.5"><MaterialDot name={line.material_name} />{line.material_name} · <span className="font-semibold tabular-nums">{formatMm(line.thickness_mm)}</span> × {line.quantity}</span>)}
          {extra > 0 && <span className="text-muted-foreground">+{extra} việc</span>}
        </span>
        <span className="text-sm tabular-nums text-muted-foreground">
          {order.status === "OPEN" && `${lines_done}/${lines_total} việc`}
          {order.status === "DONE" && `Xong ${formatDate(order.completed_at)}`}
          {order.status === "RECALLED" && `Thu hồi ${formatDate(order.recalled_at)}${order.recall_reason ? ` · ${order.recall_reason}` : ""}`}
        </span>
        <DuePill order={order} />
        <span className="w-full text-xs text-muted-foreground">{order.created_by.name} lập · {formatDate(order.created_at)}</span>
      </Link>
    </li>
  );
}

export function CustomerCuttingSection({ customerId }: { customerId: string }) {
  return usePermissions().can(PERMISSIONS.cuttingRead) ? <NowProvider><Section customerId={customerId} /></NowProvider> : null;
}

function Section({ customerId }: { customerId: string }) {
  const [tab, setTab] = useState<Tab>("open");
  const [page, setPage] = useState(1);
  const list = useList(customerId, tab, page, PAGE);
  // Counts for the other tabs: one-row queries, only the `total` is used.
  const counts = { open: useList(customerId, "open", 1, 1).data?.total, done: useList(customerId, "done", 1, 1).data?.total, recalled: useList(customerId, "recalled", 1, 1).data?.total };
  const total = list.data?.total ?? 0;
  return (
    <section className="card p-6 sm:p-8">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h2 className="text-lg font-semibold">Phiếu cắt</h2>
          <p className="mt-1 text-sm text-muted-foreground">Các phiếu cắt của khách hàng này.</p>
        </div>
        <Link to={`/cutting?customer=${customerId}&tab=${tab}`} className="text-sm font-semibold text-accent hover:underline">Xem tất cả</Link>
      </div>
      <div role="tablist" className="mt-5 inline-flex gap-1 rounded-2xl bg-muted p-1">
        {TABS.map((item) => (
          <button key={item.id} role="tab" aria-selected={tab === item.id} onClick={() => { setTab(item.id); setPage(1); }}
            className={cn("flex min-h-10 items-center gap-1.5 rounded-xl px-3.5 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent", tab === item.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            {item.label}{counts[item.id] !== undefined && <span className="text-xs tabular-nums opacity-70">{counts[item.id]}</span>}
          </button>
        ))}
      </div>
      <div className="mt-4">
        {list.isLoading ? <div className="h-20 animate-pulse rounded-xl bg-muted" />
          : list.isError ? <p className="text-sm text-danger-fg">Không tải được danh sách phiếu cắt.</p>
          : total === 0 ? <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border py-8 text-center"><p className="text-sm text-muted-foreground">{EMPTY[tab]}</p></div>
          : <ul className="space-y-2">{list.data?.items.map((order) => <Row key={order.id} order={order} />)}</ul>}
      </div>
      {total > PAGE && (
        <div className="mt-3 flex items-center justify-between text-sm tabular-nums text-muted-foreground">
          <span>{(page - 1) * PAGE + 1}–{Math.min(total, page * PAGE)} / {total}</span>
          <div className="flex gap-1">
            <Button variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" />Trang trước</Button>
            <Button variant="ghost" disabled={page * PAGE >= total} onClick={() => setPage(page + 1)}>Trang sau<ChevronRight className="h-4 w-4" /></Button>
          </div>
        </div>
      )}
    </section>
  );
}
