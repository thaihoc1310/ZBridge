import { cn } from "../../lib/cn";

const labels: Record<string, string> = {
  CONNECTED: "Đã kết nối", DISCONNECTED: "Mất kết nối", CONNECTING: "Đang kết nối",
  AUTH_REQUIRED: "Cần xác thực", ERROR: "Có lỗi", SENT: "Đã gửi", FAILED: "Thất bại",
  SUCCEEDED: "Thành công", PROCESSING: "Đang gọi", SENDING: "Đang gửi", available: "Khả dụng", unavailable: "Không khả dụng",
};

export function StatusBadge({ status }: { status: string }) {
  const positive = ["CONNECTED", "SENT", "SUCCEEDED", "available"].includes(status);
  const pending = ["CONNECTING", "PROCESSING", "SENDING"].includes(status);
  return (
    <span className={cn(
      "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
      positive && "bg-success-bg text-success-fg", pending && "bg-info-bg text-info-fg",
      !positive && !pending && "bg-danger-bg text-danger-fg",
    )}>
      <span className={cn("h-1.5 w-1.5 rounded-full", positive ? "bg-success-fg" : pending ? "animate-pulse-soft bg-info-fg" : "bg-danger-fg")} />
      {labels[status] ?? status}
    </span>
  );
}
