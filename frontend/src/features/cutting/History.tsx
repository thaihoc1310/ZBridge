import { ChevronDown, History as HistoryIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/cn";
import { useEvents } from "./api";
import { PRIORITIES } from "./components";
import { formatDay, formatDayTime, formatMm } from "./format";
import type { CuttingEvent } from "./types";

type Rec = Record<string, unknown>;
const FIELDS: Record<string, string> = { thickness_mm: "độ dày", quantity: "số lượng", material_name: "chất liệu", material_id: "chất liệu", note: "ghi chú" };
const show = (field: string, value: unknown) => (field === "thickness_mm" ? formatMm(Number(value)) : value === null || value === "" ? "(trống)" : String(value));
const when = (value: unknown) => (typeof value === "string" ? formatDayTime(value) : "không hạn");
const spec = (line: Rec) => `${line.material_name} ${formatMm(Number(line.thickness_mm))} × ${line.quantity}`;
/** Names a việc by number, or, given `held` (a banner for the cutter), by what it is. */
type Held = (no: unknown) => string | undefined;
const day = (value: unknown) => (typeof value === "string" ? formatDay(value, true) : "không hạn");
const pair = (value: unknown) => (Array.isArray(value) ? value : [null, null]);

function revised(data: Rec, held?: Held) {
  const lineText = (line: Rec) => (held ? spec(line) : `việc ${line.no} (${line.material_name} · ${formatMm(Number(line.thickness_mm))} × ${line.quantity})`);
  const parts: string[] = [];
  const list = (key: string) => (Array.isArray(data[key]) ? (data[key] as Rec[]) : []);
  list("lines_added").forEach((line) => parts.push(`thêm ${lineText(line)}`));
  list("lines_removed").forEach((line) => parts.push(`bỏ ${lineText(line)}`));
  list("lines_changed").forEach((line) => {
    Object.entries((line.changes ?? {}) as Rec).forEach(([field, change]) => {
      const [from, to] = pair(change);
      parts.push(`đổi ${(held && held(line.no)) ?? `việc ${line.no}`}: ${FIELDS[field] ?? field} từ ${show(field, from)} sang ${show(field, to)}`);
    });
  });
  if (data.due_at) parts.push(`đổi hạn từ ${when(pair(data.due_at)[0])} sang ${when(pair(data.due_at)[1])}`);
  if (data.due_on) parts.push(`đổi hạn từ ${day(pair(data.due_on)[0])} sang ${day(pair(data.due_on)[1])}`);
  if (data.ordered_on) parts.push(`đổi ngày đặt từ ${day(pair(data.ordered_on)[0])} sang ${day(pair(data.ordered_on)[1])}`);
  if (data.priority) parts.push(`đổi mức ưu tiên từ ${PRIORITIES[Number(pair(data.priority)[0])]?.label ?? "?"} sang ${PRIORITIES[Number(pair(data.priority)[1])]?.label ?? "?"}`);
  if (data.note) parts.push("đổi ghi chú phiếu");
  if (data.customer) parts.push(`đổi khách từ ${pair(data.customer)[0]} sang ${pair(data.customer)[1]}`);
  if (Array.isArray(data.files_added) && data.files_added.length) parts.push(`thêm tệp ${data.files_added.join(", ")}`);
  if (Array.isArray(data.files_removed) && data.files_removed.length) parts.push(`bỏ tệp ${data.files_removed.join(", ")}`);
  return (parts.length ? parts.join("; ") : "sửa phiếu") + (data.reason ? ` — lý do: ${data.reason}` : "");
}

export function describeEvent(event: CuttingEvent, held?: Held) {
  const d = event.data as Rec;
  const no = event.line_no;
  const lines = Array.isArray(d.lines) ? (d.lines as unknown[]).join(", ") : String(no ?? "");
  switch (event.type) {
    case "created": return "tạo phiếu";
    case "revised": return revised(d, held);
    case "claimed": return `nhận việc ${lines}`;
    case "released": return `trả việc ${no}`;
    case "completed": return `xong việc ${no}`;
    case "reopened": return `hoàn tác Xong việc ${no}`;
    case "unassigned": return `gỡ ${d.previous_holder ?? "người nhận"} khỏi việc ${no}`;
    case "assigned": return held ? `giao việc: ${held(no) ?? `việc ${no}`}` : `giao việc ${no} cho ${d.to ?? "thợ"}`;
    case "marked_done": return `đánh dấu xong việc ${no}`;
    case "marked_open": return held ? `đánh dấu chưa xong: ${held(no) ?? `việc ${no}`}` : `đánh dấu chưa xong việc ${no}`;
    case "recalled": return `thu hồi phiếu${d.reason ? ` — lý do: ${d.reason}` : ""}`;
    case "recall_acknowledged": return "đã biết phiếu bị thu hồi";
    case "order_completed": return "phiếu hoàn tất, mọi việc đã xong";
    case "order_reopened": return "phiếu mở lại";
    default: return event.type;
  }
}

export function History({ orderId }: { orderId: string }) {
  const [open, setOpen] = useState(false);
  const events = useEvents(orderId, open);
  return (
    <section className="card">
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex min-h-14 w-full items-center gap-3 rounded-xl px-5 text-left text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <HistoryIcon className="h-5 w-5 text-accent" />Lịch sử
        <ChevronDown className={cn("ml-auto h-5 w-5 text-muted-foreground transition", open && "rotate-180")} />
      </button>
      {open && (
        <div className="border-t border-border px-5 py-4">
          {events.isLoading && <p className="text-sm text-muted-foreground">Đang tải lịch sử…</p>}
          {events.isError && <p className="text-sm text-danger-fg">Không tải được lịch sử.</p>}
          <ol className="space-y-3">
            {events.data?.map((event) => (
              <li key={event.id} className="flex gap-3 text-sm leading-relaxed">
                <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-accent/60" />
                <p><span className="tabular-nums text-muted-foreground">{formatDayTime(event.created_at)}</span> · <span className="font-semibold">{event.actor.name}</span> {describeEvent(event)}</p>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
