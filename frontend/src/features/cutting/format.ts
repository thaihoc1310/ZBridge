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

export { daysBetween, dueBadge, formatDay, vnDate, type Due } from "./days";

export function parseDecimal(value: string) {
  const n = Number(value.trim().replace(",", "."));
  return value.trim() && Number.isFinite(n) ? n : NaN;
}
