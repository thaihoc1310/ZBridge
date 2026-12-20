import { OctagonAlert } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { formatMm, formatTime } from "./format";
import { useOrderAction } from "./api";
import type { StopRequest } from "./types";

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
