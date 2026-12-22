import assert from "node:assert/strict";
import { test } from "node:test";
import { initials } from "./format.ts";

test("initials", () => {
  assert.equal(initials("Lan (Kỹ thuật)"), "LA");
  assert.equal(initials("Cắt 01"), "C1");
  assert.equal(initials("Cắt 02"), "C2");
  assert.equal(initials("Cty Đại Việt - Đơn hàng 2026"), "CĐ");
  assert.equal(initials("Quản trị hệ thống"), "QT");
  assert.equal(initials(""), "ZG");
});
