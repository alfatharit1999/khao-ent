import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReceipt, receiptPrices } from "../lib/receipt.ts";
const orders = [
  ["R1 หยี", "ข้าวไข่เจียวหมูสับ"],
  ["R1 จ๊ะจ๋า", "ข้าวยำไข่ต้มหมูสับ"],
  ["R1 อิง", "ข้าวหมูสามชั้นทอดคั่วพริกเกลือ"],
  ["R1 ขวัญ", "ข้าวไข่ข้นหมูสับ"],
  ["R2 นิว", "ข้าวกระเทียมหมู"],
  ["R3 ขวัญ", "ข้าวลาบหมูสับเผ็ดน้อย + ไข่ต้ม"],
  ["R1 กีต้าร์", "ข้าวลาบหมูสับเผ็ดน้อย + ไข่ต้ม 2 ฟอง"],
  ["อ.ไพบูลย์", "ข้าวผัดไข่เค็มหมู"],
].map(([name, menu_item], i) => ({
  id: String(i),
  people: { name, category: i === 7 ? "professor" : name.slice(0, 2) },
  menu_item,
}));

test("Thai grid OCR, corrupted names and delivery header", () => {
  const { rows, total } = parseReceipt(
    `พิ1 wii: ข้าวไข่เจียวหมูสับ 1 50 50.00
R1 จ๊ะจํา: ข้าวยําไข่ตัมหมูสับ 1 60 60.00
R1 อิง: ข้าวหมสามชั้นทอดคั่วพริกเกลือ 1 65 65.00
พิ1 ขวัญ: ข้าวไข่ขันหมูสับ 1 50 50.00
R2 นิว: ข้าวกระเทียมหมู 1 50 50.00
R3 ขวัญ: ข้าวลาบหมูสับเผ็ดน้อย + ไข่ตัม 1 60 60.00
— OPD — (OPD ENT ห้อง ไหไธลไทาธทใชั้น 5) 8
R1 กีต้าร์: ข้าวลาบหมูสับเผ็ดน้อย + ไข่ตัม 2 ฟอง 1 70 70.00
อ.ไพบูลย์ เขียนชื่อ หน้ากล่อง
1 OR: ข้าวผัดไข่เค็มหมู (60) 1 60 60.00
รวม 8 กล่อง
8.00 465.00`,
    orders,
  );
  assert.equal(total, "465");
  assert.deepEqual(
    rows.map((r) => r.id),
    orders.map((o) => o.id),
  );
  assert.equal(receiptPrices(rows, orders), null);
  const prices = receiptPrices(
    rows.map((r) => ({ ...r, confirmed: true })),
    orders,
  );
  assert.deepEqual([...prices.values()], [50, 60, 65, 50, 50, 60, 70, 60]);
});
test("pasted text, Thai digits and duplicate nicknames", () => {
  const { rows, total } = parseReceipt(
    "R1 ขวัญ ๕๐ บาท, R3 ขวัญ: 60\nนิว ฿50.50\nรวม 160.50",
    orders,
  );
  assert.equal(total, "160.5");
  assert.deepEqual(
    [...receiptPrices(rows, orders)],
    [
      ["3", 50],
      ["5", 60],
      ["4", 50.5],
    ],
  );
  assert.equal(parseReceipt("ขวัญ 55", orders).rows[0].id, "");
  assert.equal(parseReceipt("R2 ขวัญ 55", orders).rows[0].id, "");
  assert.equal(receiptPrices([...rows, rows[0]], orders), null);
});
test("misread amounts, mismatched saved prices and both locations require review", () => {
  const { rows, total } = parseReceipt(
    "R2 นิว 5000\nR1 ขวัญ 50\nR3 ขวัญ 60",
    orders.map((o) =>
      o.id === "3"
        ? { ...o, price: 55 }
        : o.id === "5"
          ? { ...o, location: "BOTH" }
          : o,
    ),
  );
  assert.equal(total, "");
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.uncertain));
  assert.equal(receiptPrices(rows, orders), null);
  assert.equal(parseReceipt("R2 นิว 50.123", orders).rows.length, 0);
  assert.throws(() => parseReceipt("นิว 50\n".repeat(200), orders));
});

test("repair printed decimal only when corroborated, never silently", () => {
  const { rows } = parseReceipt(
    "R2 นิว 1 50 5000\nR1 ขวัญ 1 75 76\nR3 ขวัญ 2 60 120.00\nR1 อิง 5000",
    orders,
  );
  assert.deepEqual(
    rows.map((r) => r.amount),
    ["50", "", "120", "5000"],
  );
  assert.match(rows[0].warning, /ทศนิยม/);
  assert.match(rows[1].warning, /ไม่ตรง/);
  assert.equal(receiptPrices([rows[0]], orders), null);
  assert.equal(receiptPrices([{ ...rows[1], confirmed: true }], orders), null);
  assert.equal(
    receiptPrices([{ ...rows[0], confirmed: true }], orders).get("4"),
    50,
  );
});

test("noisy cohort hints remain reviewable, same nickname and dish must not break ties", () => {
  const same = orders.map((o) => ({ ...o, menu_item: "ข้าวผัดหมู" }));
  const { rows } = parseReceipt(
    "RI ขวัญ 50\n83 ขวัญ 60\nขวัญ: ข้าวผัดหมู 60\nพ2 นิว 60",
    same,
  );
  assert.deepEqual(
    rows.map((r) => r.id),
    ["3", "5", "", "4"],
  );
  assert.ok(rows.every((r) => r.uncertain));
  assert.equal(parseReceipt("R1 อิง: ข้าวไข่เจียวหมูสับ 50", orders).rows[0].id, "");
});

test("similar OCR variants are scoped to their cohort and never auto-confirmed", () => {
  const same = ["R1 อิ๊น", "R2 ซีน", "R2 โบ", "R3 ป๋วย", "R1 ด้า"].map(
    (name, i) => ({
      id: String(i),
      people: { name, category: name.slice(0, 2) },
      menu_item: "ข้าวผัดหมู",
    }),
  );
  const { rows } = parseReceipt(
    "RI Bu 50\n82 Bu 60\nR2 Tu 55\nR3 ป่วย 65\nR1 ต้า 55",
    same,
  );
  assert.deepEqual(
    rows.map((r) => r.id),
    same.map((o) => o.id),
  );
  assert.ok(rows.every((r) => r.uncertain));
});
test("photo review checks repeated nicknames even with a plausible year", () => {
  const { rows } = parseReceipt(
    "วันที่ 03/11/26\nR1 ขวัญ 1 50 50.00\nR3 ขวัญ 1 60 60.00",
    orders,
    true,
  );
  assert.deepEqual(
    rows.map((r) => r.id),
    ["3", "5"],
  );
  assert.ok(rows.every((r) => r.uncertain && r.warning.includes("ชั้นปี")));
  assert.equal(receiptPrices(rows, orders), null);
});
