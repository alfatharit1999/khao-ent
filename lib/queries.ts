import { todayISO } from "./format";
import { getSupabase } from "./supabase";
import type { Balance, Order, Person, FundEntry, Setting } from "./types";

export type OrderWithPerson = Order & {
  people: { name: string; category: Person["category"]; sort_order: number } | null;
};

function db() {
  const s = getSupabase();
  if (!s) throw new Error("not-configured");
  return s;
}

export async function getPeople(): Promise<Person[]> {
  const { data, error } = await db()
    .from("people")
    .select("*")
    .eq("active", true)
    .order("sort_order");
  if (error) throw error;
  return data as Person[];
}

/**
 * Public: add a new person (visiting professor/fellow, etc.) without a PIN.
 * Returns the created person's id so the caller can auto-select them.
 */
export async function createPerson(
  name: string,
  category: Person["category"],
): Promise<string> {
  const { data, error } = await db()
    .from("people")
    .insert({ name: name.trim(), category, sort_order: 500 })
    .select("id")
    .single();
  if (error) throw error;
  return (data as { id: string }).id;
}

/** All people incl. inactive — for the admin management list. */
export async function getAllPeople(): Promise<Person[]> {
  const { data, error } = await db()
    .from("people")
    .select("*")
    .order("sort_order");
  if (error) throw error;
  return data as Person[];
}

export async function getOrdersForDate(date: string): Promise<OrderWithPerson[]> {
  const { data, error } = await db()
    .from("orders")
    .select("*, people(name, category, sort_order)")
    .eq("order_date", date);
  if (error) throw error;
  return (data as OrderWithPerson[]).sort(
    (a, b) => (a.people?.sort_order ?? 0) - (b.people?.sort_order ?? 0),
  );
}

export async function getBalances(): Promise<Balance[]> {
  const { data, error } = await db()
    .from("balances")
    .select("*")
    .order("sort_order");
  if (error) throw error;
  return data as Balance[];
}

export async function upsertMyOrder(input: {
  person_id: string;
  order_date: string;
  location: "OR" | "OPD" | "BOTH" | null;
  menu_item: string | null;
  price: number | null;
}): Promise<void> {
  const { error } = await db()
    .from("orders")
    .upsert(input, { onConflict: "person_id,order_date" });
  if (error) throw error;
}

/** Orderer fills in the restaurant's actual price for one person's meal. */
export async function updateOrderPrice(
  person_id: string,
  order_date: string,
  price: number | null,
): Promise<void> {
  const { error } = await db()
    .from("orders")
    .update({ price })
    .eq("person_id", person_id)
    .eq("order_date", order_date);
  if (error) throw error;
}

export async function deleteMyOrder(
  person_id: string,
  order_date: string,
): Promise<void> {
  const { error } = await db()
    .from("orders")
    .delete()
    .eq("person_id", person_id)
    .eq("order_date", order_date);
  if (error) throw error;
}

export async function getSpendBetween(
  start: string,
  end: string,
): Promise<Record<string, number>> {
  const { data, error } = await db()
    .from("orders")
    .select("person_id, price")
    .gte("order_date", start)
    .lte("order_date", end);
  if (error) throw error;
  const out: Record<string, number> = {};
  (data as { person_id: string; price: number }[]).forEach((r) => {
    out[r.person_id] = (out[r.person_id] ?? 0) + Number(r.price);
  });
  return out;
}

// ---- Professor daily meal + day seal (managed by the order person) --------

export async function getDayState(date: string): Promise<import("./types").DayState> {
  const { data, error } = await db()
    .from("day_state")
    .select("*")
    .eq("date", date)
    .maybeSingle();
  if (error) throw error;
  if (!data) return { date, sealed: false, prof_status: null };
  return {
    date,
    sealed: Boolean(data.sealed),
    prof_status: data.prof_status ?? null,
  };
}

/** The professor's most recent meal before `beforeDate` — to avoid repeats. */
export async function getLastProfessorOrder(
  professor_id: string,
  beforeDate: string,
): Promise<{ order_date: string; menu_item: string | null } | null> {
  const { data, error } = await db()
    .from("orders")
    .select("order_date, menu_item")
    .eq("person_id", professor_id)
    .lt("order_date", beforeDate)
    .not("menu_item", "is", null)
    .order("order_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data as { order_date: string; menu_item: string | null } | null;
}

/** Set the professor's meal for a day. `location` 'BOTH' = two boxes (×2 charge). */
export async function setProfessorMeal(input: {
  professor_id: string;
  date: string;
  location: "OR" | "OPD" | "BOTH";
  menu_item: string;
  unit_price: number;
}): Promise<void> {
  const total = input.unit_price * (input.location === "BOTH" ? 2 : 1);
  const { error: oErr } = await db()
    .from("orders")
    .upsert(
      {
        person_id: input.professor_id,
        order_date: input.date,
        location: input.location,
        menu_item: input.menu_item,
        price: total,
      },
      { onConflict: "person_id,order_date" },
    );
  if (oErr) throw oErr;
  const { error: sErr } = await db()
    .from("day_state")
    .upsert(
      { date: input.date, prof_status: "ordering", updated_at: new Date().toISOString() },
      { onConflict: "date" },
    );
  if (sErr) throw sErr;
}

/** Mark the professor as not ordering today (removes any meal row). */
export async function skipProfessor(
  professor_id: string,
  date: string,
): Promise<void> {
  const { error: dErr } = await db()
    .from("orders")
    .delete()
    .eq("person_id", professor_id)
    .eq("order_date", date);
  if (dErr) throw dErr;
  const { error: sErr } = await db()
    .from("day_state")
    .upsert(
      { date, prof_status: "skip", updated_at: new Date().toISOString() },
      { onConflict: "date" },
    );
  if (sErr) throw sErr;
}

export async function getFundEntries(): Promise<FundEntry[]> {
  const { data, error } = await db()
    .from("fund_entries")
    .select("*")
    .order("date", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data as FundEntry[];
}

export async function createTopupRequest(
  person_id: string,
  amount: number,
): Promise<void> {
  const s = db();
  // Credit is added immediately so the balance updates right away.
  const { error: cErr } = await s.from("credits").insert({
    person_id,
    type: "topup",
    amount,
    note: "เติมเครดิตด้วยตัวเอง",
  });
  if (cErr) throw cErr;
  // Audit log for admin to cross-check with bank transfer (non-blocking).
  await s.from("topup_requests").insert({ person_id, amount }).then();
}

export async function getMyTopupRequests(
  person_id: string,
): Promise<import("./types").TopupRequest[]> {
  const { data, error } = await db()
    .from("topup_requests")
    .select("*")
    .eq("person_id", person_id)
    .order("created_at", { ascending: false })
    .limit(5);
  if (error) throw error;
  return data as import("./types").TopupRequest[];
}

export async function getTopupRequests(): Promise<
  import("./types").TopupRequestWithPerson[]
> {
  const { data, error } = await db()
    .from("topup_requests")
    .select("*, people(name)")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data as import("./types").TopupRequestWithPerson[];
}

export async function requestSettlement(
  person_id: string,
  amount: number,
  date: string,
): Promise<void> {
  const { error } = await db().from("credits").insert({
    person_id,
    date,
    type: "settlement",
    amount: -Math.abs(amount),
    note: "ขอเงินคืน (ร้องขอโดยผู้ใช้)",
  });
  if (error) throw error;
}

/** Manual balance adjustment by admin (signed amount). Anon client + RLS. */
export async function addAdjustment(
  person_id: string,
  amount: number,
  note: string,
): Promise<void> {
  const { error } = await db().from("credits").insert({
    person_id,
    type: "adjustment",
    amount,
    note,
  });
  if (error) throw error;
}

/** Mark a top-up log entry as verified against the bank transfer. */
export async function markTopupChecked(id: string): Promise<void> {
  const { error } = await db()
    .from("topup_requests")
    .update({ status: "approved", resolved_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

/**
 * Reverse a top-up: the credit was added when the user submitted, so removing
 * the entry must also claw back that amount (insert a negative adjustment),
 * then delete the log row.
 */
export async function reverseTopup(
  id: string,
  person_id: string,
  amount: number,
): Promise<void> {
  const s = db();
  const { error: cErr } = await s.from("credits").insert({
    person_id,
    type: "adjustment",
    amount: -Math.abs(amount),
    note: "ยกเลิกการเติมเครดิต (แอดมิน)",
  });
  if (cErr) throw cErr;
  const { error: dErr } = await s.from("topup_requests").delete().eq("id", id);
  if (dErr) throw dErr;
}

// ---- Order claims (orderer claims back what they fronted) -----------------

export async function getClaimForDate(
  date: string,
): Promise<import("./types").OrderClaim | null> {
  const { data, error } = await db()
    .from("order_claims")
    .select("*")
    .eq("date", date)
    .maybeSingle();
  if (error) throw error;
  return data as import("./types").OrderClaim | null;
}

/** Orderer identifies themselves for the day (creates a draft claim). */
export async function startClaim(
  date: string,
  orderer_id: string,
): Promise<void> {
  const { error } = await db()
    .from("order_claims")
    .insert({ date, orderer_id, status: "draft" });
  if (error) throw error;
}

/** Undo a draft (e.g. wrong orderer picked) before it's submitted. */
export async function cancelDraftClaim(id: string): Promise<void> {
  const { error } = await db()
    .from("order_claims")
    .delete()
    .eq("id", id)
    .eq("status", "draft")
    .is("total_paid", null);
  if (error) throw error;
}

// A draft with total_paid set is an interrupted submission. Its prices and
// payout are frozen. Replaying it uses the same primary key in credits.
export async function submitClaim(input: {
  claim: import("./types").OrderClaim;
  before: OrderWithPerson[];
  orders: OrderWithPerson[];
  paid: number;
}): Promise<void> {
  const { claim, before, orders, paid } = input;
  const { id, date, orderer_id } = claim;
  const s = db();
  const changed = new Error("รายการเปลี่ยนแล้ว กรุณาโหลดหน้าใหม่และตรวจบิลอีกครั้ง");
  const retry = new Error(
    "บันทึกไม่ครบ กรุณาโหลดหน้าใหม่และตรวจสถานะเคลมก่อนลองอีกครั้ง",
  );
  const satang = (value: number) => Math.round(value * 100);
  if (
    date > todayISO() ||
    !orders.length ||
    orders.some(
      (o) =>
        o.order_date !== date ||
        o.price == null ||
        !Number.isFinite(o.price) ||
        o.price < 0,
    )
  )
    throw changed;
  const total = orders.reduce((sum, o) => sum + satang(o.price!), 0);
  const own = orders.find((o) => o.person_id === orderer_id)?.price ?? 0;
  const rolled = (total - satang(own)) / 100;
  if (total <= 0 || total !== satang(paid)) throw changed;

  const verify = async (expected: OrderWithPerson[]) => {
    const [latest, current] = await Promise.all([
      getOrdersForDate(date),
      getClaimForDate(date),
    ]);
    if (
      current?.id !== id ||
      current.status !== "draft" ||
      current.orderer_id !== orderer_id ||
      current.total_paid !== claim.total_paid ||
      latest.length !== expected.length ||
      latest.some(
        (o) =>
          !expected.some(
            (old) =>
              old.id === o.id &&
              old.person_id === o.person_id &&
              o.price === old.price &&
              o.menu_item === old.menu_item &&
              o.location === old.location,
          ),
      )
    )
      throw changed;
  };
  await verify(before);
  if (claim.total_paid == null) {
    // Compare each original price before replacing it. A stale tab must not
    // overwrite a correction made by another resident.
    for (const o of orders) {
      const old = before.find((x) => x.id === o.id);
      if (!old) throw changed;
      if (old.price === o.price) continue;
      const query = s
        .from("orders")
        .update({ price: o.price })
        .eq("id", o.id)
        .eq("order_date", date);
      const { data, error } = await (
        old.price == null
          ? query.is("price", null)
          : query.eq("price", old.price)
      ).select("id");
      if (error || data?.length !== 1) throw retry;
    }
    await verify(orders);
    const { data, error } = await s
      .from("order_claims")
      .update({ total_paid: paid, rolled_amount: rolled })
      .eq("id", id)
      .eq("orderer_id", orderer_id)
      .eq("status", "draft")
      .is("total_paid", null)
      .select("id");
    if (error || data?.length !== 1) throw retry;
  } else if (claim.total_paid !== paid || claim.rolled_amount !== rolled) {
    throw changed;
  }

  const { error: creditError } = await s.from("credits").insert({
    id,
    person_id: orderer_id,
    date,
    type: "front_credit",
    amount: rolled,
    note: `เคลมค่าข้าว ${date} (ออกแทนคนอื่น)`,
  });
  if (creditError) {
    if (creditError.code !== "23505") throw retry;
    const { data } = await s
      .from("credits")
      .select("id")
      .eq("id", id)
      .eq("person_id", orderer_id)
      .eq("date", date)
      .eq("type", "front_credit")
      .eq("amount", rolled);
    if (data?.length !== 1) throw retry;
  }
  const ownOrder = orders.find((o) => o.person_id === orderer_id);
  if (ownOrder) {
    const { data, error } = await s
      .from("orders")
      .update({ fronted: true })
      .eq("id", ownOrder.id)
      .select("id");
    if (error || data?.length !== 1) throw retry;
  }
  const { data, error } = await s
    .from("order_claims")
    .update({ status: "pending" })
    .eq("id", id)
    .eq("status", "draft")
    .eq("total_paid", paid)
    .select("id");
  if (error || data?.length !== 1) throw retry;
}

export async function getClaims(): Promise<
  import("./types").OrderClaimWithPerson[]
> {
  const { data, error } = await db()
    .from("order_claims")
    .select("*, people(name)")
    .neq("status", "draft")
    .order("date", { ascending: false });
  if (error) throw error;
  return data as import("./types").OrderClaimWithPerson[];
}

export async function approveClaim(id: string): Promise<void> {
  const { error } = await db()
    .from("order_claims")
    .update({ status: "approved", resolved_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

/**
 * Revert a claim: claw back the rolled credit (offsetting adjustment), un-front
 * the orderer's own meal, and delete the claim so the day can be redone.
 */
export async function revertClaim(input: {
  id: string;
  orderer_id: string;
  date: string;
  rolled_amount: number;
}): Promise<void> {
  const s = db();
  const { error: cErr } = await s.from("credits").insert({
    person_id: input.orderer_id,
    date: input.date,
    type: "adjustment",
    amount: -Math.abs(input.rolled_amount),
    note: `ยกเลิกเคลมค่าข้าว ${input.date} (แอดมิน)`,
  });
  if (cErr) throw cErr;
  const { error: oErr } = await s
    .from("orders")
    .update({ fronted: false })
    .eq("person_id", input.orderer_id)
    .eq("order_date", input.date);
  if (oErr) throw oErr;
  const { error: dErr } = await s
    .from("order_claims")
    .delete()
    .eq("id", input.id);
  if (dErr) throw dErr;
}

export async function getSettings(): Promise<Record<string, string>> {
  const { data, error } = await db().from("settings").select("*");
  if (error) throw error;
  const out: Record<string, string> = {};
  (data as Setting[]).forEach((s) => (out[s.key] = s.value));
  return out;
}
