import assert from "node:assert/strict";
import { test } from "node:test";
import { daysBetween, dueBadge, formatDay, vnDate } from "./days.ts";

// 2026-12-21 23:30 in Vietnam is still the 21st there, already the 21st in UTC too; 00:30 VN is the 22nd.
const lateEvening = Date.parse("2026-12-21T16:30:00Z");
const pastMidnight = Date.parse("2026-12-21T17:30:00Z");

test("vnDate follows the Vietnam calendar, not UTC", () => {
  assert.equal(vnDate(0, lateEvening), "2026-12-21");
  assert.equal(vnDate(0, pastMidnight), "2026-12-22");
  assert.equal(vnDate(1, lateEvening), "2026-12-22");
  assert.equal(vnDate(-21, lateEvening), "2026-11-30");
});

test("daysBetween and formatDay", () => {
  assert.equal(daysBetween("2026-12-30", "2027-01-02"), 3);
  assert.equal(daysBetween("2026-12-21", "2026-12-20"), -1);
  assert.equal(formatDay("2026-03-05"), "05/03");
  assert.equal(formatDay("2026-03-05", true), "05/03/2026");
});

test("dueBadge counts Vietnam days", () => {
  const open = (due_on: string | null) => dueBadge({ due_on, status: "OPEN", completed_at: null }, pastMidnight);
  assert.deepEqual(open(null), { label: "Không hạn", tone: "muted" });
  assert.deepEqual(open("2026-12-22"), { label: "Hạn hôm nay", tone: "warning" });
  assert.deepEqual(open("2026-12-23"), { label: "Hạn ngày mai", tone: "warning" });
  assert.deepEqual(open("2026-12-21"), { label: "Trễ 1 ngày", tone: "danger" });
  assert.deepEqual(open("2026-12-30"), { label: "Hạn 30/12", tone: "normal" });
  const done = (completed_at: string) => dueBadge({ due_on: "2026-12-21", status: "DONE", completed_at }, pastMidnight);
  assert.equal(done("2026-12-21T16:59:00Z").label, "Đúng hạn"); // 23:59 VN on the due day
  assert.equal(done("2026-12-21T17:01:00Z").label, "Trễ 1 ngày"); // 00:01 VN the next day
});
