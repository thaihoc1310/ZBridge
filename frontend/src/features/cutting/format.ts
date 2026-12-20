import { VIETNAM_TIME_ZONE } from "../../lib/format";

const vn = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("vi-VN", { timeZone: VIETNAM_TIME_ZONE, hour12: false, ...options });

export const formatMm = (value: number) => `${value.toLocaleString("vi-VN", { maximumFractionDigits: 3 })} mm`;
export const formatTime = (iso: string) => vn({ hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
export function formatDayTime(iso: string) {
  const parts = vn({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso));
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${read("day")}/${read("month")} · ${read("hour")}:${read("minute")}`;
}
export const formatClock = (date: Date) => vn({ hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(date);

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function span(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} phút`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} giờ` : `${Math.round(hours / 24)} ngày`;
}

export type Due = { label: string; tone: "muted" | "success" | "warning" | "danger" | "normal" };

/** Deadline badge: done orders freeze at completion, open ones count down in Vietnam time. */
export function dueBadge(order: { due_at: string | null; status: string; completed_at: string | null }, now = Date.now()): Due {
  if (!order.due_at) return { label: "Không hạn", tone: "muted" };
  const due = new Date(order.due_at).getTime();
  if (order.status === "DONE" && order.completed_at) {
    const late = new Date(order.completed_at).getTime() - due;
    return late > 0 ? { label: `Trễ ${span(late)}`, tone: "danger" } : { label: "Đúng hạn", tone: "success" };
  }
  const left = due - now;
  if (left < 0) return { label: `Trễ ${span(-left)}`, tone: "danger" };
  if (left < 24 * 3_600_000) return { label: `Còn ${span(left)}`, tone: "warning" };
  return { label: formatDayTime(order.due_at), tone: "normal" };
}

/** Shortcut helpers for the form's quick-due chips (Vietnam wall clock, UTC+7). */
export function vnDayAt(offsetDays: number, hour: number) {
  const vnNow = new Date(Date.now() + 7 * 3_600_000);
  vnNow.setUTCDate(vnNow.getUTCDate() + offsetDays);
  vnNow.setUTCHours(hour, 0, 0, 0);
  return new Date(vnNow.getTime() - 7 * 3_600_000).toISOString();
}

export function parseDecimal(value: string) {
  const n = Number(value.trim().replace(",", "."));
  return value.trim() && Number.isFinite(n) ? n : NaN;
}
