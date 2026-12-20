import type { OrderWithPerson } from "./queries";

export type ReceiptRow = {
  line: string;
  id: string;
  amount: string;
  warning?: string;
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

// Observed OCR variants are hints only. Scope them to the printed year and
// today's orders: "Bu" can mean two different people in different cohorts.
const aliases = new Map<string, string>([
  ["R1 จ๊ะจํา", "จ๊ะจ๋า"],
  ["R1 อิ้น", "อิ๊น"],
  ["R1 bu", "อิ๊น"],
  ["R1 fu", "อิ๊น"],
  ["R1 wii", "หยี"],
  ["R1 พยี", "หยี"],
  ["R1 ล้า", "ด้า"],
  ["R1 ต้า", "ด้า"],
  ["R1 สมาชล์", "สมายล์"],
  ["R2 tu", "โบ"],
  ["R2 bu", "ซีน"],
  ["R2 ซึน", "ซีน"],
  ["R2 ไอเตีย", "ไอเดีย"],
  ["R2 โอเดีย", "ไอเดีย"],
  ["R3 ป่วย", "ป๋วย"],
  ["R3 ป้วย", "ป๋วย"],
  ["R3 the", "ป๋วย"],
  ["R3 tha", "ป๋วย"],
]);

const noMatch = { id: "", uncertain: true };
function nickname(name: string) {
  return clean(name.replace(/^[RF]\s*[123]\s*/i, "").replace(/^พี่/, ""));
}
function suggest(label: string, orders: OrderWithPerson[]) {
  const trimmed = label.replace(/^[^a-z0-9ก-ฮ]+/i, "");
  if (/^[RF]\s*(?:[04-9]|\d{2})/i.test(trimmed)) return noMatch;
  const prefix = trimmed.match(
    /^(?:([RF])\s*([123])|(?:8|พ|พิ|กิ|ศิ|ค|ส)([123])|R([ILTYSA])(?=\s))/i,
  );
  const year =
    prefix && (prefix[2] || prefix[3] || (/[SA]/i.test(prefix[4]) ? "3" : "1"));
  const group = prefix && (prefix[1]?.toUpperCase() ?? "R") + year;
  const body = trimmed.slice(prefix?.[0].length ?? 0).replace(/^[.\s-]+/, "");
  const parts = body.split(/[:：]/, 2);
  const name = clean(
    (parts.length === 2 ? parts[0] : body.split(/[\s=–-]/)[0]).replace(
      /^พี่/,
      "",
    ),
  );
  const menu = clean(parts[1] ?? body.replace(/^\S+\s*/, ""));
  const alias = aliases.get(group + " " + name);
  const candidates = orders.flatMap((o) => {
    if (!o.people || (group && group !== o.people.category)) return [];
    const nick = nickname(o.people.name);
    const dish = clean(o.menu_item ?? "");
    const dishScore =
      dish.length >= 5
        ? Math.max(similarity(menu, dish), similarity(clean(body), dish))
        : 0;
    const exact = !!nick && name === nick;
    const nameScore = exact
      ? 1
      : alias === nick
        ? 0.93
        : similarity(name, nick);
    // A distinct dish can recover a garbled name. When dishes repeat,
    // the name must distinguish them. Never break a tie by database order.
    const score =
      Math.max(nameScore, dishScore) + 0.42 * Math.min(nameScore, dishScore);
    return [{ id: o.id, exact, nameScore, dishScore, score }];
  });
  const exact = candidates.filter((c) => c.exact);
  const ranked = candidates.sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (!best) return noMatch;
  if (exact.length === 1) {
    const hit = exact[0];
    if (
      candidates.some(
        (c) =>
          c.id !== hit.id &&
          c.dishScore >= 0.86 &&
          c.dishScore > hit.dishScore + 0.18,
      )
    )
      return noMatch;
    return {
      id: hit.id,
      uncertain:
        !!(prefix && !prefix[1]) || (menu.length >= 5 && hit.dishScore < 0.6),
    };
  }
  if (exact.length > 1 && (!best.exact || best.dishScore < 0.75))
    return noMatch;
  if (
    Math.max(best.nameScore, best.dishScore) < 0.63 ||
    best.score - (ranked[1]?.score ?? 0) < 0.12
  )
    return noMatch;
  if (
    candidates.some(
      (c) =>
        c.id !== best.id && c.nameScore >= 0.9 && c.nameScore > best.nameScore,
    )
  )
    return noMatch;
  return { id: best.id, uncertain: true };
}

// Check the two money columns independently, in satang. Only repair a lost
// decimal point when quantity × unit price independently supports the repair.
function checkColumns(label: string, amount: number) {
  const columns = label.match(
    /\s+([1-9]|[iIl])\s*[.\[\]]*\s+(\d{1,5}(?:\.\d{1,2})?)$/,
  );
  if (!columns || /^[RF]$/i.test(label.slice(0, columns.index).trim()))
    return { label, amount, warning: "" };
  const quantity = Number(columns[1]) || 1;
  const unit = Number(columns[2]);
  const expected = quantity * Math.round(unit * 100);
  label = label.slice(0, columns.index).trim();
  if (expected === Math.round(amount * 100))
    return { label, amount, warning: "" };
  if (expected === amount && amount >= 1000 && unit >= 10 && unit <= 250)
    return {
      label,
      amount: expected / 100,
      warning:
        "อาจตกจุดทศนิยม · คำนวณจาก " +
        quantity +
        " × " +
        unit +
        " บาท กรุณาตรวจบิล",
    };
  return {
    label,
    amount: null,
    warning:
      "ราคาไม่ตรงกัน · " +
      quantity +
      " × " +
      unit +
      " บาท แต่ยอดท้ายแถว " +
      amount +
      " บาท โปรดดูบิลแล้วกรอกเอง",
  };
}

export function parseReceipt(
  raw: string,
  orders: OrderWithPerson[],
  fromPhoto = false,
) {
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
    if (/^(?:วันที่|date\b|เลขที่|เวลา|โทร|จำนวน|รวม\s*\d+\s*กล่อง\s*$)/i.test(line))
      continue;
    if (!line || /(?:tel\b|โทร|ซอย|ส่งตึก|treatment|ออเดอร์ข้าว)/i.test(line))
      continue;
    if (/เขียนชื่อ|หน้ากล่อง/.test(line)) {
      professor = /ไพบูล/.test(line);
      continue;
    }
    const match = line
      .replace(/\s+\.$/, "")
      .match(
        /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(?:บาท|฿|บ\.?|thb|\.\-|\)|-)?$/i,
      );
    if (!match) continue;
    // Never interpret the tail of a malformed decimal as a separate price.
    if (/[.,]$/.test(line.slice(0, match.index))) continue;
    if (/^[-+]?\d+\s*[-/]\s*\d+/.test(line)) continue;
    const printed = Number(
      match[1].replaceAll(",", "") + "." + (match[2] ?? "0"),
    );
    if (printed <= 0 || printed > 99999) continue;
    let label = line.slice(0, match.index).replace(/[฿(=\s-]+$/g, "");
    if (
      /^(?:ยอด|รวม|สุทธิ|grand total|total)/i.test(label) ||
      /^\d+\.00$/.test(label)
    ) {
      total = String(printed);
      continue;
    }
    const checked = checkColumns(label, printed);
    const { amount } = checked;
    label = checked.label;
    if (!/[a-zก-ฮ]/i.test(label) || /^[RF]\s*$/i.test(label)) continue;
    if (/^[RF]\s*[123]/i.test(label)) professor = false;
    const isBox =
      professor && /^(?:[01•*.-]+\s*)?(?:OR|OPD|0\S+|O\S+)\s*:/i.test(label);
    const suggestion = suggest(isBox ? "อ.ไพบูลย์" : label, orders);
    const order = orders.find((o) => o.id === suggestion.id);
    let warning = checked.warning;
    if (!warning && amount != null && (amount > 250 || amount < 10))
      warning = "ราคานอกช่วงปกติ · ตรวจตัวเลขและจุดทศนิยม";
    if (!warning && order?.location === "BOTH")
      warning = "ส่งสองที่ · ตรวจว่าราคารวมทั้งสองกล่องแล้ว";
    if (!warning && order?.price != null && Number(order.price) !== amount)
      warning = "ราคาต่างจากที่บันทึกไว้";
    // Even a plausible OCR year can be wrong when two residents share a name.
    if (
      !warning &&
      fromPhoto &&
      order?.people &&
      orders.some(
        (o) =>
          o.id !== order.id &&
          o.people &&
          nickname(o.people.name) === nickname(order.people!.name),
      )
    )
      warning = "ชื่อเล่นซ้ำ · ตรวจชั้นปีและเมนู";
    if (warning || isBox) suggestion.uncertain = true;
    if (rows.length >= 120) throw new Error("เกิน 120 รายการ กรุณาตรวจบิลอีกครั้ง");
    rows.push({
      line,
      amount: amount == null ? "" : String(amount),
      warning,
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
