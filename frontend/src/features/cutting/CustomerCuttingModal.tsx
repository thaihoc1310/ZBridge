import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, queryString } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { cn } from "../../lib/cn";
import { formatDate } from "../../lib/format";
import { PERMISSIONS } from "../../lib/permissions";
import { usePermissions } from "../../lib/session";
import { DuePill, linkButton, MaterialDot, NowProvider } from "./components";
import { formatDay, formatMm } from "./format";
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
      <Link to={`/cutting/orders/${order.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border p-3.5 transition hover:border-accent/40 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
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
        <span className="w-full text-xs text-muted-foreground">đặt {formatDay(order.ordered_on, true)} · {order.created_by.name} lập {formatDate(order.created_at)}</span>
      </Link>
    </li>
  );
}

/** The customer page's "Phiếu cắt" popup: this customer's orders by tab, plus a shortcut to create one. */
export function CustomerCuttingModal({ open, onClose, customerId, customerName }: { open: boolean; onClose: () => void; customerId: string; customerName: string }) {
  return (
    <Modal open={open} onClose={onClose} className="max-w-3xl" title="Phiếu cắt" description={`Các phiếu cắt của ${customerName}.`}>
      <NowProvider><Orders customerId={customerId} /></NowProvider>
    </Modal>
  );
}

function Orders({ customerId }: { customerId: string }) {
  const canWrite = usePermissions().can(PERMISSIONS.cuttingWrite);
  const [tab, setTab] = useState<Tab>("open");
  const [page, setPage] = useState(1);
  const list = useList(customerId, tab, page, PAGE);
  // Counts for the other tabs: one-row queries, only the `total` is used.
  const counts = { open: useList(customerId, "open", 1, 1).data?.total, done: useList(customerId, "done", 1, 1).data?.total, recalled: useList(customerId, "recalled", 1, 1).data?.total };
  const total = list.data?.total ?? 0;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 border-b border-border">
        <div role="tablist" className="mr-auto flex gap-6">
          {TABS.map((item) => (
            <button key={item.id} role="tab" aria-selected={tab === item.id} onClick={() => { setTab(item.id); setPage(1); }}
              className={cn("-mb-px inline-flex min-h-11 items-center gap-2 whitespace-nowrap border-b-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent",
                tab === item.id ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {item.label}{counts[item.id] !== undefined && <span className={cn("min-w-5 rounded-full px-1.5 text-center text-xs leading-5 tabular-nums", tab === item.id ? "bg-accent text-white" : "bg-muted text-muted-foreground")}>{counts[item.id]}</span>}
            </button>
          ))}
        </div>
        <Link to={`/cutting?customer=${customerId}&tab=${tab}`} className="mb-2 text-sm font-semibold text-accent hover:underline">Xem trên trang Phiếu cắt</Link>
      </div>
      <div className="mt-4">
        {list.isLoading ? <div className="h-20 animate-pulse rounded-xl bg-muted" />
          : list.isError ? <p className="text-sm text-danger-fg">Không tải được danh sách phiếu cắt.</p>
          : total === 0 ? <div className="rounded-xl border border-dashed border-border py-8 text-center text-sm text-muted-foreground">{EMPTY[tab]}</div>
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
      {canWrite && (
        <div className="mt-6 flex justify-end border-t border-border pt-5">
          <Link to={`/cutting/new?customer=${customerId}`} className={linkButton.primary}><Plus className="h-4 w-4" />Tạo phiếu cắt</Link>
        </div>
      )}
    </div>
  );
}
