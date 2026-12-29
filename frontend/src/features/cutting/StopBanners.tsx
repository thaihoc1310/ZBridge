import { OctagonAlert, PencilLine, UserPlus } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { formatMm, formatTime } from "./format";
import { Link } from "react-router-dom";
import { PERMISSIONS } from "../../lib/permissions";
import { usePermissions } from "../../lib/session";
import { useChangeNotices, useOrderAction } from "./api";
import { describeEvent } from "./History";
import type { ChangeNotice, StopRequest } from "./types";

function Banner({ request }: { request: StopRequest }) {
  const acknowledge = useOrderAction(request.order_id);
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-xl border-2 border-red-600 bg-danger-bg p-4 text-danger-fg sm:flex-row sm:items-center">
      <OctagonAlert className="hidden h-8 w-8 shrink-0 sm:block" />
      <div className="min-w-0 flex-1 text-[15px] leading-relaxed">
        <p className="font-semibold">
          <span className="font-mono">{request.code}</span> · {request.customer_name} đã bị thu hồi — dừng cắt:
        </p>
        <ul className="mt-0.5 font-semibold">
          {request.lines.map((line) => (
            <li key={line.id}>Việc {line.no} ({line.material_name} · {formatMm(line.thickness_mm)} × {line.quantity})</li>
          ))}
        </ul>
        <p className="mt-0.5 text-sm">
          {request.recall_reason ? `Lý do: ${request.recall_reason} — ` : ""}{request.recalled_by?.name ?? "Kỹ thuật"}, {formatTime(request.recalled_at)}
        </p>
      </div>
      <Button variant="danger" className="min-h-14 shrink-0 px-8 text-base" loading={acknowledge.isPending} onClick={() => acknowledge.mutate({ path: "acknowledge-recall" })}>
        Đã biết
      </Button>
    </div>
  );
}

export function StopBanners({ requests }: { requests: StopRequest[] }) {
  if (!requests.length) return null;
  return <div className="mb-3 space-y-2">{requests.map((request) => <Banner key={request.order_id} request={request} />)}</div>;
}

function ChangeBanner({ notice }: { notice: ChangeNotice }) {
  const held = (no: unknown) => { const line = notice.lines.find((item) => item.no === no); return line && `${line.material_name} ${formatMm(line.thickness_mm)} × ${line.quantity}`; };
  const assigned = notice.events.every((event) => event.type === "assigned");
  const acknowledge = useOrderAction(notice.order_id);
  return (
    <div role="status" className="flex flex-col gap-3 rounded-xl border border-warning-border bg-warning-bg p-4 text-warning-fg sm:flex-row sm:items-center">
      {assigned ? <UserPlus className="hidden h-7 w-7 shrink-0 sm:block" /> : <PencilLine className="hidden h-7 w-7 shrink-0 sm:block" />}
      <div className="min-w-0 flex-1 text-[15px] leading-relaxed">
        <p className="font-semibold">
          <Link to={`/cutting/orders/${notice.order_id}`} className="font-mono underline-offset-2 hover:underline">{notice.code}</Link> · {notice.customer_name} {assigned ? "— bạn vừa được giao việc:" : "vừa được sửa, bạn đang cắt phiếu này:"}
        </p>
        <ul className="mt-0.5">
          {notice.events.map((event) => (
            <li key={event.id}><span className="tabular-nums">{formatTime(event.created_at)}</span> · {event.actor.name} {describeEvent(event, held)}</li>
          ))}
        </ul>
      </div>
      <Button variant="secondary" className="min-h-12 shrink-0 px-6" loading={acknowledge.isPending} onClick={() => acknowledge.mutate({ path: "acknowledge-changes", body: { until: notice.events[notice.events.length - 1]?.created_at } })}>
        Đã biết
      </Button>
    </div>
  );
}

/** Edits to orders where this cutter holds a line, shown until they tap "Đã biết". */
export function ChangeBanners() {
  const notices = useChangeNotices(usePermissions().can(PERMISSIONS.cuttingWork)).data ?? [];
  if (!notices.length) return null;
  return <div className="mb-3 space-y-2">{notices.map((notice) => <ChangeBanner key={notice.order_id} notice={notice} />)}</div>;
}
