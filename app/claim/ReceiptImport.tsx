import { useEffect, useState } from "react";
import type { OrderWithPerson } from "@/lib/queries";
import {
  parseReceipt,
  receiptPrices,
  validPrice,
  type ReceiptRow,
} from "@/lib/receipt";
import { readReceipt } from "@/lib/readReceipt";
import { baht, thaiDate } from "@/lib/format";

const input =
  "min-w-0 rounded-lg border border-border bg-background p-2 text-sm";
export function ReceiptImport({
  orders,
  date,
  onApply,
  onReview,
}: {
  orders: OrderWithPerson[];
  date: string;
  onApply: (prices: Map<string, number>, total: string) => void;
  onReview: (active: boolean) => void;
}) {
  const [photo, setPhoto] = useState("");
  const [small, setSmall] = useState(false);
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo);
    },
    [photo],
  );
  const [text, setText] = useState("");
  const [rows, setRows] = useState<ReceiptRow[]>([]);
  const [total, setTotal] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [paste, setPaste] = useState(false);
  const update = (index: number, change: Partial<ReceiptRow>) =>
    setRows(rows.map((r, i) => (i === index ? { ...r, ...change } : r)));
  const reset = () => {
    setPhoto("");
    setSmall(false);
    setRows([]);
    setText("");
    setError("");
    setPaste(false);
    onReview(false);
  };
  function parse(value: string, fromPhoto = !!photo) {
    let result;
    try {
      result = parseReceipt(value, orders, fromPhoto);
    } catch (e) {
      setError(e instanceof Error ? e.message : "กรุณาตรวจข้อความ");
      setPaste(true);
      return;
    }
    setRows(result.rows);
    setTotal(result.total);
    setPaste(!result.rows.length);
    setError(
      result.rows.length ? "" : "ไม่พบราคา ลองแก้ข้อความให้มีชื่อและราคาท้ายบรรทัด",
    );
  }
  async function scan(file: File) {
    if (file.size > 20 * 1024 * 1024) {
      setError("กรุณาเลือกรูปไม่เกิน 20 MB");
      return;
    }
    onReview(true);
    setPhoto(URL.createObjectURL(file));
    setProgress(0);
    setError("");
    try {
      const value = await readReceipt(file, setProgress);
      setText(value);
      parse(value, true);
    } catch {
      setError("อ่านรูปไม่ได้ ลองใช้รูป JPG หรือวางข้อความจากร้าน");
      setPaste(true);
    } finally {
      setProgress(null);
    }
  }
  const prices = receiptPrices(rows, orders);
  const active = rows.filter((r) => !r.skip);
  const sum =
    active.reduce((s, r) => s + Math.round(Number(r.amount) * 100), 0) / 100;
  const reviewCount = active.filter(
    (r) =>
      !r.id ||
      !validPrice(r.amount) ||
      (r.uncertain && !r.confirmed) ||
      active.some((a) => a !== r && a.id === r.id),
  ).length;
  const missing = orders.filter((o) => !active.some((r) => r.id === o.id));
  return (
    <section className="space-y-3 rounded-2xl border border-brand/30 bg-surface p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">เติมราคาจากบิล · {thaiDate(date)}</h3>
        {(paste || rows.length > 0) && progress === null ? (
          <button onClick={reset} className="text-xs text-muted">
            ยกเลิก
          </button>
        ) : null}
      </div>
      {photo && progress === null ? (
        <>
          <details className="rounded-xl bg-background p-2">
            <summary className="cursor-pointer text-xs text-brand">
              ดูรูปบิลต้นฉบับ
            </summary>
            <div className="mt-2 max-h-80 overflow-auto">
              <img
                src={photo}
                alt="บิลต้นฉบับ"
                className="min-w-full max-w-none"
                onLoad={(e) => setSmall(e.currentTarget.naturalWidth < 650)}
              />
            </div>
          </details>
          {small ? (
            <p className="text-xs text-debt">
              รูปขนาดเล็ก · ตรวจชื่อและจุดทศนิยม หรือใช้ภาพต้นฉบับที่ชัดกว่า
            </p>
          ) : null}
        </>
      ) : null}
      {progress !== null ? (
        <p role="status">กำลังอ่านบิลบนเครื่อง… {progress}%</p>
      ) : paste ? (
        <>
          <textarea
            className={input + " w-full"}
            aria-label="ข้อความจากร้าน"
            rows={6}
            maxLength={30001}
            placeholder={
              "วางข้อความจากร้าน เช่น\nR2 นิว ข้าวกระเทียมหมู 50\nR3 ขวัญ 60\nรวม 110"
            }
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            className="w-full rounded-xl bg-brand p-3 text-white"
            disabled={!text.trim()}
            onClick={() => parse(text)}
          >
            จับคู่กับออเดอร์
          </button>
        </>
      ) : rows.length === 0 ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            <label className="cursor-pointer rounded-xl bg-brand p-3 text-center font-semibold text-white focus-within:ring-2">
              เลือกรูปบิล
              <input
                className="sr-only"
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void scan(file);
                  e.target.value = "";
                }}
              />
            </label>
            <button
              className="rounded-xl border border-brand p-3 font-semibold text-brand"
              onClick={() => {
                setPaste(true);
                onReview(true);
              }}
            >
              วางข้อความ
            </button>
          </div>
          <p className="text-xs text-muted">
            อ่านรูปบนเครื่องของคุณ · ตรวจชื่อและราคาก่อนเคลม
          </p>
        </>
      ) : (
        <>
          <p className="text-xs text-muted">
            {active.length} รายการ ·{" "}
            {reviewCount
              ? "ต้องตรวจอีก " + reviewCount + " รายการ"
              : "ตรวจครบแล้ว"}
            {orders.some((o) => o.location === "BOTH")
              ? " · ถ้าส่งสองที่ ให้ใส่ราคารวมทั้งสองกล่องในแถวเดียว แล้วข้ามอีกแถว"
              : ""}
          </p>
          {rows.map((r, i) => {
            const order = orders.find((o) => o.id === r.id);
            const duplicate =
              r.id && active.some((a) => a !== r && a.id === r.id);
            return (
              <div key={i} className="space-y-2 border-t border-border pt-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="break-all text-xs text-muted">{r.line}</p>
                  <button
                    className="shrink-0 text-xs text-brand"
                    onClick={() => update(i, { skip: !r.skip })}
                  >
                    {r.skip ? "คืนแถว" : "ข้าม"}
                  </button>
                </div>
                {!r.skip ? (
                  <>
                    <div className="flex gap-2">
                      <select
                        aria-label={"ชื่อแถว " + (i + 1)}
                        className={input + " flex-1"}
                        value={r.id}
                        onChange={(e) =>
                          update(i, {
                            id: e.target.value,
                            uncertain: true,
                            confirmed: false,
                          })
                        }
                      >
                        <option value="">เลือกชื่อ</option>
                        {orders.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.people?.name} · {o.location}
                          </option>
                        ))}
                      </select>
                      <input
                        className={input + " w-20 text-right"}
                        aria-label={"ราคาแถว " + (i + 1)}
                        inputMode="decimal"
                        value={r.amount}
                        onChange={(e) =>
                          update(i, {
                            amount: e.target.value,
                            uncertain: true,
                            confirmed: false,
                          })
                        }
                      />
                    </div>
                    <p className="text-xs">
                      {order?.menu_item}{" "}
                      {order?.price != null &&
                      Number(order.price) !== Number(r.amount)
                        ? " · ราคาเดิม " + baht(Number(order.price))
                        : ""}
                    </p>
                    {r.warning ? (
                      <p className="text-xs text-debt">{r.warning}</p>
                    ) : null}
                    {!validPrice(r.amount) ? (
                      <p className="text-xs text-debt">
                        ใส่ราคามากกว่า 0 และทศนิยมไม่เกิน 2 ตำแหน่ง
                      </p>
                    ) : null}
                    {duplicate ? (
                      <p className="text-xs text-debt">ชื่อซ้ำ กรุณาแก้หรือข้ามแถว</p>
                    ) : !r.id ? (
                      <p className="text-xs text-debt">
                        ยังจับคู่ไม่ได้ เลือกชื่อหรือข้ามแถว
                      </p>
                    ) : r.uncertain ? (
                      <label className="flex items-center gap-2 text-xs text-brand">
                        <input
                          type="checkbox"
                          disabled={!validPrice(r.amount)}
                          checked={r.confirmed}
                          onChange={(e) =>
                            update(i, { confirmed: e.target.checked })
                          }
                        />
                        ยืนยัน {order?.people?.name}{" "}
                        {validPrice(r.amount) ? baht(Number(r.amount)) : ""}
                      </label>
                    ) : null}
                  </>
                ) : null}
              </div>
            );
          })}
          {missing.length > 0 ? (
            <p className="text-xs text-debt">
              ยังไม่จับคู่ · {missing.map((o) => o.people?.name).join(", ")}{" "}
              (ใช้ราคาเดิมหรือเติมเอง)
            </p>
          ) : null}
          <p>
            รวมที่เลือก {Number.isFinite(sum) ? baht(sum) : "—"}{" "}
            {total ? " · ยอดบิล " + baht(Number(total)) : ""}
          </p>
          {!total ? (
            <p className="text-xs text-debt">
              ไม่พบยอดรวม กรุณากรอกยอดที่จ่ายจริงจากบิลก่อนเคลม
            </p>
          ) : null}
          {total && Number(total) !== sum ? (
            <p className="text-xs text-debt">ยอดต่างกัน ตรวจทานก่อนเคลม</p>
          ) : null}
          <button className="text-xs text-brand" onClick={() => setPaste(true)}>
            แก้ข้อความต้นฉบับ
          </button>
          <button
            className="w-full rounded-xl bg-brand p-3 font-semibold text-white disabled:opacity-40"
            disabled={!prices}
            onClick={() => {
              if (prices) {
                onApply(prices, total);
                reset();
              }
            }}
          >
            ใช้ราคาที่ตรวจแล้ว · ยังไม่เคลม
          </button>
        </>
      )}
      {error ? (
        <p role="alert" className="text-xs text-debt">
          {error}
        </p>
      ) : null}
    </section>
  );
}
