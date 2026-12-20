import type { OrderWithPerson } from "./queries";

export type ReceiptRow = {
  line: string;
  id: string;
  amount: string;
  uncertain: boolean;
  confirmed: boolean;
  skip: boolean;
};

const clean = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9ก-๙]/g, "")
    .slice(0, 100);

function similarity(a: string, b: string) {
  if (!a || !b) return 0;
  const costs = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = costs[0];
    costs[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = costs[j];
      costs[j] = Math.min(
        above + 1,
        costs[j - 1] + 1,
        diagonal + Number(a[i - 1] !== b[j - 1]),
      );
      diagonal = above;
    }
  }
  return 1 - costs[b.length] / Math.max(a.length, b.length);
}

function suggest(label: string, orders: OrderWithPerson[]) {
  const prefix = label.match(/^(R|F|พิ|กิ|ศิ)\s*([123])/i);
  const group =
    prefix && (prefix[1].toUpperCase() === "F" ? "F" : "R") + prefix[2];
  const body = label.slice(prefix?.[0].length ?? 0).trim();
  const name = clean(body.split(/[:：\s=–-]/)[0].replace(/^พี่/, ""));
  const menu = clean(body.replace(/^[^:：\s]*[:：\s]/, ""));
  const ranked = orders
    .filter((o) => o.people && (!group || o.people.category === group))
    .map((o) => {
      const nick = clean(
        o.people!.name.replace(/^[RF]\s*[123]\s*/i, "").replace(/^พี่/, ""),
      );
      const dish = clean(o.menu_item ?? "");
      const exact = nick === name && !!nick;
      const menuScore =
        dish.length >= 5
          ? Math.max(similarity(menu, dish), clean(body).includes(dish) ? 1 : 0)
          : 0;
      return {
        id: o.id,
        exact,
        score: exact ? 2 : Math.max(similarity(name, nick), menuScore),
      };
    })
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (!best || best.score < 0.58 || best.score - (ranked[1]?.score ?? 0) < 0.1)
    return { id: "", uncertain: true };
  return {
    id: best.id,
    uncertain: !best.exact || (!!prefix && !/^[RF]/i.test(prefix[1])),
  };
}

export function parseReceipt(raw: string, orders: OrderWithPerson[]) {
  const rows: ReceiptRow[] = [];
  if (raw.length > 30000)
    throw new Error("ข้อความยาวเกินไป กรุณาวางเฉพาะบิลของวันเดียว");
  let total = "";
  let professor = false;
  for (const source of raw.split(/[\r\n;]+|,\s*(?=[a-zก-ฮ])/i)) {
    const line = source
      .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
      .replace(/[|\s]+/g, " ")
      .trim();
    if (/^[—–-]*\s*(OR|OPD)\s*(?:[—–-]|\()/i.test(line)) {
      professor = false;
      continue;
    }
    if (!line || /(?:tel\b|โทร|ซอย|ส่งตึก|treatment|ออเดอร์ข้าว)/i.test(line))
      continue;
    if (/เขียนชื่อ|หน้ากล่อง/.test(line)) {
      professor = /ไพบูล/.test(line);
      continue;
    }
    const match = line.match(
      /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(?:บาท|฿|บ\.?|thb|\.\-|\)|-)?$/i,
    );
    if (!match) continue;
    // Never interpret the tail of a malformed decimal as a separate price.
    if (/[.,]$/.test(line.slice(0, match.index))) continue;
    const amount = Number(
      match[1].replaceAll(",", "") + "." + (match[2] ?? "0"),
    );
    if (amount <= 0 || amount > 99999) continue;
    let label = line.slice(0, match.index).replace(/[฿(=\s-]+$/g, "");
    if (
      /^(?:ยอด|รวม|สุทธิ|grand total|total)/i.test(label) ||
      /^\d+\.00$/.test(label)
    ) {
      total = String(amount);
      continue;
    }
    label = label.replace(/\s+\d+\s+\d+(?:\.\d{1,2})?$/, "").trim();
    if (!/[a-zก-ฮ]/i.test(label) || /^[RF]\s*$/i.test(label)) continue;
    if (/^[RF]\s*[123]/i.test(label)) professor = false;
    const isBox =
      professor && /^(?:[01•*.-]+\s*)?(?:OR|OPD|0\S+|O\S+)\s*:/i.test(label);
    const suggestion = suggest(isBox ? "อ.ไพบูลย์" : label, orders);
    const order = orders.find((o) => o.id === suggestion.id);
    if (
      isBox ||
      order?.location === "BOTH" ||
      amount > 250 ||
      amount < 10 ||
      (order?.price != null && Number(order.price) !== amount)
    )
      suggestion.uncertain = true;
    if (rows.length >= 120) throw new Error("เกิน 120 รายการ กรุณาตรวจบิลอีกครั้ง");
    rows.push({
      line,
      amount: String(amount),
      ...suggestion,
      confirmed: false,
      skip: false,
    });
  }
  return { rows, total };
}

export function validPrice(amount: string) {
  return /^\d{1,5}(\.\d{1,2})?$/.test(amount) && Number(amount) > 0;
}

export function receiptPrices(rows: ReceiptRow[], orders: OrderWithPerson[]) {
  const prices = new Map<string, number>();
  for (const row of rows) {
    if (row.skip) continue;
    if (!row.id || (row.uncertain && !row.confirmed) || !validPrice(row.amount))
      return null;
    const order = orders.find((o) => o.id === row.id);
    if (!order || prices.has(row.id)) return null;
    prices.set(row.id, Number(row.amount));
  }
  return prices.size ? prices : null;
}
