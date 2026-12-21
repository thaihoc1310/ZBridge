import { CheckCircle2, ClipboardX, StickyNote, CopyPlus, Pencil, Undo2, Ban, SearchX } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { PERMISSIONS } from "../../lib/permissions";
import { usePermissions } from "../../lib/session";
import { useOrder, useOrderAction } from "./api";
import { DuePill, linkButton, EmptyState, OrderStatusPill, PriorityPill, ProgressBar } from "./components";
import { FilesPanel } from "./FilesPanel";
import { formatDate } from "../../lib/format";
import { formatDay, formatMm } from "./format";
import { History } from "./History";
import { LineRow } from "./LineRow";
import { useToast } from "./Toast";
import type { CuttingLine, CuttingOrder, Worker } from "./types";

type Confirm = { kind: "release" | "unassign"; line: CuttingLine } | { kind: "recall" } | null;

export function OrderDetail({ id, seed, material, thickness, offline, onBack }: {
  id: string; seed?: CuttingOrder; material: string; thickness: string; offline: boolean; onBack: () => void;
}) {
  const query = useOrder(id);
  const order = query.data ?? seed;
  if (!order) {
    return query.isError
      ? <EmptyState icon={SearchX} title="Không tìm thấy phiếu cắt này"><Button variant="secondary" onClick={onBack}>Về danh sách</Button></EmptyState>
      : <div className="space-y-4 p-1"><div className="h-28 animate-pulse rounded-xl bg-muted" /><div className="h-40 animate-pulse rounded-xl bg-muted" /></div>;
  }
  return <Detail key={order.id} order={order} material={material} thickness={thickness} offline={offline} />;
}

function Detail({ order, material, thickness, offline }: { order: CuttingOrder; material: string; thickness: string; offline: boolean }) {
  const { can } = usePermissions();
  const canWork = can(PERMISSIONS.cuttingWork);
  const canWrite = can(PERMISSIONS.cuttingWrite);
  const toast = useToast();
  const action = useOrderAction(order.id);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [reason, setReason] = useState("");
  // The board's filter comes along as comma lists: a việc matches any picked material and any picked thickness.
  const filtering = Boolean(material || thickness);
  const materials = material ? material.split(",") : [];
  const thicknesses = thickness ? thickness.split(",").map(Number) : [];
  const matches = (line: CuttingLine) => (!materials.length || materials.includes(line.material_id)) && (!thicknesses.length || thicknesses.includes(line.thickness_mm));
  const holders = order.lines.filter((line) => line.status === "CLAIMED");
  const live = order.status === "OPEN";
  const busy = offline || action.isPending;
  const pendingPath = action.isPending ? action.variables?.path ?? "" : "";
  const claiming = action.isPending && action.variables?.path === "claim" ? (action.variables.body as { line_ids: string[] }).line_ids : [];

  const run = (path: string, body?: unknown, onDone?: () => void) => action.mutate({ path, body }, { onSuccess: onDone });
  const lineAction = (line: CuttingLine, verb: string) => `lines/${line.id}/${verb}`;
  const handlers = {
    claim: (line: CuttingLine) => run("claim", { line_ids: [line.id], content_version: order.content_version }),
    complete: (line: CuttingLine) => run(lineAction(line, "complete"), { content_version: order.content_version }, () =>
      toast(`Đã xong việc ${line.no}`, { action: { label: "Hoàn tác", run: () => action.mutate({ path: lineAction(line, "reopen") }) } })),
    release: (line: CuttingLine) => setConfirm({ kind: "release", line }),
    reopen: (line: CuttingLine) => run(lineAction(line, "reopen")),
    unassign: (line: CuttingLine) => setConfirm({ kind: "unassign", line }),
    assign: (line: CuttingLine, worker: Worker) => run(lineAction(line, "assign"), { user_id: worker.id }, () => toast(`Đã giao việc ${line.no} cho ${worker.name}`)),
    markDone: (line: CuttingLine) => run(lineAction(line, "mark-done"), undefined, () =>
      toast(`Đã đánh dấu xong việc ${line.no}`, { action: { label: "Hoàn tác", run: () => action.mutate({ path: lineAction(line, "mark-open") }) } })),
    markOpen: (line: CuttingLine) => run(lineAction(line, "mark-open"), undefined, () => toast(`Đã mở lại việc ${line.no}`)),
  };
  const close = () => setConfirm(null);
  const confirmed = (path: string, body?: unknown) => run(path, body, close);

  return (
    // Wide screens: header on top, việc (+ history) left, the drawing right and kept in view while scrolling.
    <div className="flex flex-col gap-4">
      <header className="card p-4 sm:px-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-base font-semibold text-accent">{order.code}</span>
          <OrderStatusPill status={order.status} />
          <PriorityPill priority={order.priority} />
          <DuePill order={order} />
          <div className="ml-auto flex gap-2">
            {canWrite && live && <Link to={`/cutting/orders/${order.id}/edit`} className={linkButton.secondary}><Pencil className="h-4 w-4" />Sửa</Link>}
            {canWrite && live && <Button variant="secondary" className="text-danger-fg" disabled={offline} onClick={() => setConfirm({ kind: "recall" })}><Ban className="h-4 w-4" />Thu hồi</Button>}
            {canWrite && order.status === "RECALLED" && <Link to={`/cutting/new?from=${order.id}`} className={linkButton.secondary}><CopyPlus className="h-4 w-4" />Tạo lại</Link>}
          </div>
        </div>
        <h2 className="mt-1.5 text-xl font-semibold leading-tight sm:text-2xl">
          {order.customer.name}
          <span className="font-normal text-muted-foreground"> · {formatDay(order.ordered_on, true)}</span>
          {order.customer.id === null && <span className="ml-2.5 inline-block rounded-full bg-muted px-2.5 py-1 align-middle text-xs font-semibold text-muted-foreground">Khách lẻ</span>}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {order.created_by.name} lập · {formatDate(order.created_at)}
          {order.due_on && <> · hạn {formatDay(order.due_on, true)}</>}
        </p>
        {order.note && <p className="mt-3 flex max-w-3xl items-start gap-2 whitespace-pre-wrap break-words text-[15px] leading-relaxed"><StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-warning-fg" />{order.note}</p>}
        <div className="mt-3 flex max-w-2xl items-center gap-3">
          <ProgressBar done={order.progress.lines_done} total={order.progress.lines_total} className="h-2 flex-1" />
          <span className="text-sm font-medium tabular-nums">{order.progress.lines_done}/{order.progress.lines_total} việc · SL {order.progress.qty_done}/{order.progress.qty_total}</span>
        </div>
        {order.status === "RECALLED" && (
          <div className="mt-4 flex gap-3 rounded-xl border border-danger-border bg-danger-bg p-3.5 text-sm text-danger-fg">
            <ClipboardX className="mt-0.5 h-5 w-5 shrink-0" />
            <p><b>Phiếu đã bị thu hồi{order.recalled_by ? ` bởi ${order.recalled_by.name}` : ""}{order.recalled_at && `, ${formatDate(order.recalled_at)}`}.</b>{order.recall_reason && <> Lý do: {order.recall_reason}</>}</p>
          </div>
        )}
        {order.status === "DONE" && (
          <div className="mt-4 flex gap-3 rounded-xl border border-success-border bg-success-bg p-3.5 text-sm text-success-fg">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" /><p><b>Đã cắt xong toàn bộ.</b> Hoàn tất lúc {formatDate(order.completed_at)}.</p>
          </div>
        )}
      </header>

      {/* Narrow: lines → drawings → history. Wide: lines + history left, drawings sticky on the right. */}
      <div className="grid gap-4 xl:grid-cols-2 xl:grid-rows-[auto_1fr] xl:items-start 2xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section aria-label="Các việc cắt" className="min-w-0 space-y-3 xl:col-start-1">
          <ul className="space-y-3">
            {order.lines.map((line) => (
              <LineRow key={line.id} line={line} orderStatus={order.status} canWork={canWork} canWrite={canWrite} blocked={busy}
                pending={pendingPath.includes(line.id) || claiming.includes(line.id)} match={filtering && matches(line)} dim={filtering && !matches(line)} handlers={handlers} />
            ))}
          </ul>
        </section>
        <div className="min-w-0 xl:sticky xl:top-20 xl:col-start-2 xl:row-span-2 xl:row-start-1">
          {order.status === "RECALLED" && !canWrite
            ? <p className="card p-5 text-sm text-muted-foreground">Phiếu đã thu hồi nên bản vẽ không còn xem được.</p>
            : <FilesPanel code={order.code} files={order.files} />}
        </div>
        <div className="min-w-0 xl:col-start-1"><History orderId={order.id} /></div>
      </div>

      <Modal open={confirm?.kind === "release"} onClose={close} title={confirm?.kind === "release" ? `Trả việc ${confirm.line.no}?` : ""} description="Chỉ trả khi chưa bắt đầu cắt.">
        <div className="flex justify-end gap-3"><Button variant="ghost" onClick={close}>Giữ lại</Button>
          <Button loading={action.isPending} onClick={() => confirm?.kind === "release" && confirmed(lineAction(confirm.line, "release"))}>Trả việc</Button></div>
      </Modal>
      <Modal open={confirm?.kind === "unassign"} onClose={close} title="Gỡ người nhận?"
        description={confirm?.kind === "unassign" ? `${confirm.line.claimed_by?.name ?? "Người nhận"} đang giữ việc ${confirm.line.no}. Việc sẽ về trạng thái chưa ai nhận.` : ""}>
        <div className="flex justify-end gap-3"><Button variant="ghost" onClick={close}>Hủy</Button>
          <Button variant="danger" loading={action.isPending} onClick={() => confirm?.kind === "unassign" && confirmed(lineAction(confirm.line, "unassign"))}>Gỡ người nhận</Button></div>
      </Modal>
      <Modal open={confirm?.kind === "recall"} onClose={close} title={`Thu hồi ${order.code}?`} description="Phiếu sẽ dừng cắt và chuyển sang tab Thu hồi.">
        {holders.length > 0 && (
          <ul className="mb-4 space-y-1.5 rounded-xl border border-warning-border bg-warning-bg p-3.5 text-sm text-warning-fg">
            {holders.map((line) => <li key={line.id}><b>{line.claimed_by?.name}</b> đang giữ việc {line.no} ({line.material_name} · {formatMm(line.thickness_mm)}) — máy đó sẽ nhận thông báo dừng.</li>)}
          </ul>
        )}
        <label className="text-sm font-medium" htmlFor="recall-reason">Lý do (không bắt buộc)</label>
        <textarea id="recall-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={500} className="field mt-1.5 py-2.5" placeholder="Ví dụ: khách đổi bản vẽ" />
        <div className="mt-6 flex justify-end gap-3"><Button variant="ghost" onClick={close}><Undo2 className="h-4 w-4" />Không thu hồi</Button>
          <Button variant="danger" loading={action.isPending} onClick={() => confirmed("recall", { reason: reason.trim() || undefined, expected_version: order.version })}>Thu hồi phiếu</Button></div>
      </Modal>
    </div>
  );
}
