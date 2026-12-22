import assert from "node:assert/strict";
import { test } from "node:test";
import { daysBetween, dueBadge, formatDay, monthGrid, parseDay, shiftMonth, vnDate } from "./days.ts";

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
  assert.equal(open(null), null);
  assert.deepEqual(open("2026-12-22"), { label: "Hạn hôm nay", tone: "warning" });
  assert.deepEqual(open("2026-12-23"), { label: "Hạn ngày mai", tone: "warning" });
  assert.deepEqual(open("2026-12-21"), { label: "Trễ 1 ngày", tone: "danger" });
  assert.deepEqual(open("2026-12-30"), { label: "Hạn 30/12", tone: "normal" });
  const done = (completed_at: string) => dueBadge({ due_on: "2026-12-21", status: "DONE", completed_at }, pastMidnight);
  assert.equal(done("2026-12-21T16:59:00Z").label, "Đúng hạn"); // 23:59 VN on the due day
  assert.equal(done("2026-12-21T17:01:00Z").label, "Trễ 1 ngày"); // 00:01 VN the next day
});

test("parseDay accepts typed Vietnamese dates and rejects impossible ones", () => {
  assert.equal(parseDay("22/12/2026"), "2026-12-22");
  assert.equal(parseDay(" 2/1/2027 "), "2027-01-02");
  assert.equal(parseDay("29.02.2028"), "2028-02-29");
  assert.equal(parseDay("29/02/2027"), null);
  assert.equal(parseDay("31/04/2026"), null);
  assert.equal(parseDay("12/2026"), null);
  assert.equal(parseDay(""), null);
});

test("monthGrid starts on Monday and shiftMonth crosses years", () => {
  const grid = monthGrid("2026-12"); // 1 Dec 2026 is a Tuesday
  assert.equal(grid.length, 42);
  assert.equal(grid[0], "2026-11-30");
  assert.equal(grid[1], "2026-12-01");
  assert.equal(grid[41], "2027-01-10");
  assert.equal(monthGrid("2027-03")[0], "2027-03-01"); // a month starting on Monday has no lead days
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2027-01", -1), "2026-12");
});
