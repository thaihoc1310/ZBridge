// Pure helpers shared by the UI and the node tests: keep free of imports.

export type Due = { label: string; tone: "success" | "warning" | "danger" | "normal" };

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
export function dueBadge(order: { due_on: string | null; status: string; completed_at: string | null }, now = Date.now()): Due | null {
  if (!order.due_on) return null; // no due day: show nothing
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

/** A day typed by hand, "22/12/2026" (also 2/1/2027, "." or "-") → "YYYY-MM-DD"; null if it is not a real day. */
export function parseDay(text: string): string | null {
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text.trim());
  if (!match) return null;
  const [day, month, year] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
}

/** "YYYY-MM" moved by `by` months. */
export const shiftMonth = (month: string, by: number) =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 7);

/** The 42 days (six weeks, Monday first) a calendar shows for "YYYY-MM". */
export function monthGrid(month: string): string[] {
  const first = Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1);
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, index) => new Date(first + (index - lead) * 86_400_000).toISOString().slice(0, 10));
}
