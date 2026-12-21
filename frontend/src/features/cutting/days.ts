// Pure helpers shared by the UI and the node tests: keep free of imports.

export type Due = { label: string; tone: "muted" | "success" | "warning" | "danger" | "normal" };

/** "YYYY-MM-DD" of the Vietnam calendar day `offsetDays` from the given instant. */
export function vnDate(offsetDays = 0, at = Date.now()) {
  return new Date(at + 7 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);
}
const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000;
/** Whole days from `from` to `to`, both "YYYY-MM-DD". */
export const daysBetween = (from: string, to: string) => Math.round(dayNumber(to) - dayNumber(from));
/** "20/12" (short) or "20/12/2026" for a "YYYY-MM-DD" day. */
export const formatDay = (day: string, withYear = false) => `${day.slice(8, 10)}/${day.slice(5, 7)}${withYear ? `/${day.slice(0, 4)}` : ""}`;

/** Deadline badge on Vietnam calendar days: done orders freeze at completion, open ones count down. */
export function dueBadge(order: { due_on: string | null; status: string; completed_at: string | null }, now = Date.now()): Due {
  if (!order.due_on) return { label: "Không hạn", tone: "muted" };
  if (order.status === "DONE" && order.completed_at) {
    const late = daysBetween(order.due_on, vnDate(0, new Date(order.completed_at).getTime()));
    return late > 0 ? { label: `Trễ ${late} ngày`, tone: "danger" } : { label: "Đúng hạn", tone: "success" };
  }
  const left = daysBetween(vnDate(0, now), order.due_on);
  if (left < 0) return { label: `Trễ ${-left} ngày`, tone: "danger" };
  if (left === 0) return { label: "Hạn hôm nay", tone: "warning" };
  if (left === 1) return { label: "Hạn ngày mai", tone: "warning" };
  return { label: `Hạn ${formatDay(order.due_on)}`, tone: "normal" };
}
