import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/500.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/plus-jakarta-sans/800.css";
import "./styles.css";
import { call, inApp, onMobile, setupChrome, share } from "./native";
import { askIfDue, noteGoodMoment } from "./review";

// ---- Types (mirror the Rust side) ------------------------------------------------------

type Strategy = "snowball" | "avalanche" | "custom";
type Kind = "credit_card" | "store_card" | "car_loan" | "student_loan" | "mortgage" | "personal_loan" | "medical" | "other";
interface Month {
  year: number;
  month: number;
}
interface Debt {
  id: string;
  name: string;
  kind: Kind;
  balance: number;
  startBalance: number;
  apr: number;
  minPayment: number;
  createdMs: number;
}
interface Payment {
  id: string;
  debtId: string;
  amount: number;
  dateMs: number;
  note: string;
}
interface Settings {
  budget: number;
  strategy: Strategy;
  currency: string;
  customOrder: string[];
}
interface Book {
  debts: Debt[];
  payments: Payment[];
  settings: Settings;
}
interface Payoff {
  debtId: string;
  month: Month | null;
  months: number | null;
  interest: number;
}
interface YearPoint {
  year: number | null;
  balance: number;
}
interface Plan {
  strategy: Strategy;
  budget: number;
  months: number;
  debtFree: Month | null;
  totalInterest: number;
  totalPaid: number;
  shortBudget: boolean;
  order: string[];
  payoffs: Payoff[];
  yearly: YearPoint[];
}
interface Comparison {
  snowball: Plan;
  avalanche: Plan;
  custom: Plan;
  bump: number;
  bumped: Month | null;
}
interface View {
  book: Book;
  owed: number;
  paid: number;
  minTotal: number;
  firstMonth: Month;
  plans: Comparison;
}

// ---- Helpers ----------------------------------------------------------------------------

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const locale = navigator.language || "en-US";
let currency = "USD";
let view: View;

const KINDS: [Kind, string][] = [
  ["credit_card", "Credit card"],
  ["store_card", "Store card"],
  ["car_loan", "Car loan"],
  ["student_loan", "Student loan"],
  ["mortgage", "Mortgage"],
  ["personal_loan", "Personal loan"],
  ["medical", "Medical"],
  ["other", "Other"],
];
const STRAT_NAME: Record<Strategy, string> = { snowball: "Snowball", avalanche: "Avalanche", custom: "Your order" };

const REGION_CURRENCY: Record<string, string> = {
  US: "USD", GB: "GBP", IN: "INR", SG: "SGD", CA: "CAD", AU: "AUD", NZ: "NZD", JP: "JPY", ZA: "ZAR",
  PH: "PHP", MY: "MYR", AE: "AED", NG: "NGN", KE: "KES", PK: "PKR", BR: "BRL", MX: "MXN", CH: "CHF",
  SE: "SEK", NO: "NOK", DK: "DKK", PL: "PLN", ID: "IDR", TH: "THB", HK: "HKD", KR: "KRW", IE: "EUR",
  DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR", BE: "EUR", AT: "EUR", PT: "EUR", FI: "EUR", GR: "EUR",
};
const CURRENCIES = ["USD", "EUR", "GBP", "INR", "CAD", "AUD", "NZD", "SGD", "JPY", "ZAR", "PHP", "MYR", "AED", "NGN", "KES", "PKR", "BRL", "MXN", "CHF", "SEK", "NOK", "DKK", "PLN", "IDR", "THB", "HKD", "KRW"];

function guessCurrency(): string {
  const region = (locale.split("-")[1] || "").toUpperCase();
  return REGION_CURRENCY[region] || "USD";
}

function fractionDigits(): number {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

function money(cents: number, decimals = 0): string {
  const d = Math.min(decimals, fractionDigits());
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(cents / 100);
  } catch {
    return (cents / 100).toFixed(d);
  }
}

function compact(cents: number): string {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(cents / 100);
  } catch {
    return money(cents);
  }
}

/** "1,234.56" (or "1.234,56" where the comma is the decimal mark) → cents. */
function parseMoney(s: string): number {
  const decimalComma = (1.5).toLocaleString(locale).includes(",");
  let t = s.replace(/[^\d.,-]/g, "");
  t = decimalComma ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  const v = parseFloat(t);
  return Number.isFinite(v) ? Math.round(v * 100) : NaN;
}

function plainAmount(cents: number): string {
  const d = fractionDigits();
  const v = cents / 100;
  return d === 0 || Number.isInteger(v) ? String(Math.round(v)) : v.toFixed(2).replace(".", (1.5).toLocaleString(locale).includes(",") ? "," : ".");
}

function monthName(m: Month | null): string {
  if (!m) return "Never";
  return new Intl.DateTimeFormat(locale, { month: "short", year: "numeric" }).format(new Date(m.year, m.month - 1, 1));
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function firstMonth(): Month {
  const d = new Date();
  const m = d.getMonth() + 2; // next month, 1-based
  return m > 12 ? { year: d.getFullYear() + 1, month: m - 12 } : { year: d.getFullYear(), month: m };
}

function plan(): Plan {
  return view.plans[view.book.settings.strategy];
}

function debtName(id: string): string {
  return view.book.debts.find((d) => d.id === id)?.name ?? "Removed debt";
}

function toast(text: string, ms = 2600): void {
  const t = $("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout((t as unknown as { _t?: number })._t);
  (t as unknown as { _t?: number })._t = window.setTimeout(() => (t.hidden = true), ms);
}

function confetti(): void {
  const box = $("confetti");
  const colors = ["#f2a541", "#0f5b46", "#5c9e86", "#ffd28a", "#2f7c63"];
  box.innerHTML = Array.from({ length: 46 }, (_, i) => {
    const left = Math.random() * 100;
    const delay = Math.random() * 0.5;
    return `<i style="left:${left}%;background:${colors[i % colors.length]};animation-delay:${delay}s"></i>`;
  }).join("");
  window.setTimeout(() => (box.innerHTML = ""), 2600);
}

// ---- Talking to the Rust side -----------------------------------------------------------

async function run(cmd: string, args: Record<string, unknown> = {}): Promise<boolean> {
  try {
    const v = await call<View>(cmd, { first: firstMonth(), ...args });
    setView(v);
    return true;
  } catch (e) {
    if (inApp) toast(String(e));
    return false;
  }
}

function setView(v: View): void {
  view = v;
  if (!view.book.settings.currency) {
    currency = guessCurrency();
    if (inApp) void call<View>("set_settings", { first: firstMonth(), patch: { currency } }).then(setView);
  } else {
    currency = view.book.settings.currency;
  }
  render();
}

// ---- Rendering --------------------------------------------------------------------------

let tab: "plan" | "debts" | "payments" = "plan";

function render(): void {
  renderPlan();
  renderDebts();
  renderPayments();
}

function showTab(t: typeof tab): void {
  tab = t;
  for (const s of ["plan", "debts", "payments"] as const) $(`tab-${s}`).hidden = s !== t;
  document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((b) => {
    if (b.dataset.tab === t) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
}

function renderPlan(): void {
  const p = plan();
  const b = view.book;
  const active = b.debts.filter((d) => d.balance > 0);
  const hero = $("hero");
  hero.classList.remove("warn");
  const total = view.paid + view.owed;
  const pct = total > 0 ? Math.round((view.paid / total) * 100) : 0;
  const figures = `<div class="figures">
      <div><small>Left to pay</small><b>${money(view.owed)}</b></div>
      <div><small>Paid so far</small><b>${money(view.paid)}</b></div>
      <div><small>Months</small><b>${p.debtFree ? p.months : "–"}</b></div>
    </div>
    <div class="bar"><span style="width:${pct}%"></span></div>`;

  if (b.debts.length === 0) {
    hero.innerHTML = `<div class="kicker">Your debt-free date</div><h2>Start your plan</h2>
      <p>Add each debt with its balance, interest rate and minimum payment. Snowball works out the month you will be debt-free, and the fastest way to get there.</p>
      <button class="hero-btn" data-act="add-debt">Add your first debt</button>`;
    $("plan-body").innerHTML = "";
    return;
  }
  if (active.length === 0) {
    hero.innerHTML = `<div class="kicker">You did it</div><h2>Debt-free!</h2>${figures}`;
    $("plan-body").innerHTML = `<div class="empty"><b>Every debt is paid off.</b>Add a new one any time to plan it.</div>`;
    return;
  }
  if (!p.debtFree) {
    hero.classList.add("warn");
    hero.innerHTML = `<div class="kicker">At this monthly budget</div><h2>Never paid off</h2>
      <p>Your payments do not keep up with the interest. Raise your monthly budget below to get a date.</p>${figures}`;
  } else {
    hero.innerHTML = `<div class="kicker">You'll be debt-free in</div><h2>${monthName(p.debtFree)}</h2>${figures}`;
  }

  const s = view.plans.snowball;
  const a = view.plans.avalanche;
  const cur = b.settings.strategy;
  const diff = s.totalInterest - a.totalInterest;
  const aNote = !a.debtFree ? "" : diff > 0 ? ` · <span class="saves">saves ${money(diff)}</span>` : diff < 0 ? ` · costs ${money(-diff)} more` : " · same interest";
  const outcome = (x: Plan) => (x.debtFree ? `${monthName(x.debtFree)} · ${money(x.totalInterest)} interest` : "Never on this budget");

  // Budget slider range
  const min = view.minTotal;
  const step = Math.max(100, Math.pow(10, Math.max(2, Math.floor(Math.log10(Math.max(b.settings.budget, 100))) - 1)));
  const max = Math.ceil(Math.max(min * 3, min + 100_000, b.settings.budget * 1.5) / step) * step;
  const budget = b.settings.budget;
  const fill = max > min ? ((budget - min) / (max - min)) * 100 : 100;
  let hint = "";
  if (budget < min) hint = `<div class="hint warn">Your minimum payments add up to ${money(min)} a month.</div>`;
  else if (view.plans.bumped && (!p.debtFree || cmp(view.plans.bumped, p.debtFree) < 0))
    hint = `<div class="hint">+${money(view.plans.bump)} a month makes it ${monthName(view.plans.bumped)}</div>`;
  else hint = `<div class="hint">Everything over the minimums goes to the next debt in line.</div>`;

  // Balance-by-year chart (at most six bars)
  const pts = sample(p.yearly, 6);
  const peak = Math.max(1, ...pts.map((x) => x.balance));
  const shades = ["#0f5b46", "#2f7c63", "#3f8a70", "#5c9e86", "#7bb39e", "#9cc8b6"];
  const bars = pts
    .map((x, i) => {
      const last = i === pts.length - 1 && x.balance === 0;
      const h = Math.max(3, Math.round((x.balance / peak) * 62));
      return `<div class="col"><span class="v">${x.balance === 0 ? money(0) : compact(x.balance)}</span><div class="b" style="height:${h}px;background:${last ? "#f2a541" : shades[i % shades.length]}"></div></div>`;
    })
    .join("");
  const xs = pts.map((x) => `<span>${x.year === null ? "Now" : x.year}</span>`).join("");

  // Next up
  const nextId = p.order[0];
  const next = b.debts.find((d) => d.id === nextId);
  const nextPay = next ? p.payoffs.find((x) => x.debtId === next.id) : undefined;

  $("plan-body").innerHTML = `
    <div class="methods" role="radiogroup" aria-label="Payoff method">
      <button class="method" role="radio" aria-checked="${cur === "snowball"}" data-strategy="snowball">
        <div class="m-head"><span>Snowball</span><span class="radio"></span></div>
        <div class="m-sub">Smallest balance first</div>
        <div class="m-out">${outcome(s)}</div>
      </button>
      <button class="method" role="radio" aria-checked="${cur === "avalanche"}" data-strategy="avalanche">
        <div class="m-head"><span>Avalanche</span><span class="radio"></span></div>
        <div class="m-sub">Highest interest first</div>
        <div class="m-out">${a.debtFree ? monthName(a.debtFree) : "Never on this budget"}${aNote}</div>
      </button>
    </div>
    <button class="own-order" role="radio" aria-checked="${cur === "custom"}" data-strategy="custom">
      <span class="radio"></span><span>Your own order</span><span>${cur === "custom" ? outcome(view.plans.custom) : "Set it on the Debts tab"}</span>
    </button>

    <div class="card">
      <div class="budget-head"><span class="card-title">Monthly budget</span><button id="budget-amt" class="budget-amt" aria-label="Type your monthly budget">${money(budget)}</button></div>
      <input id="budget" type="range" min="${min}" max="${max}" step="${step}" value="${Math.max(min, budget)}" style="--fill:${fill}%" aria-label="Monthly budget" />
      ${hint}
    </div>

    <div class="card">
      <div class="card-title">Balance by year</div>
      <div class="chart">${bars}</div>
      <div class="chart-x">${xs}</div>
    </div>

    ${
      next
        ? `<div class="next"><div class="badge">1</div><div><b>Next up: ${esc(next.name)}</b><small>${money(next.balance)} left · ${nextPay?.month ? "gone by " + monthName(nextPay.month) : "not on this budget"}</small></div></div>`
        : ""
    }`;

  const slider = $<HTMLInputElement>("budget");
  slider.addEventListener("input", () => {
    const v = Number(slider.value);
    $("budget-amt").textContent = money(v);
    slider.style.setProperty("--fill", `${max > min ? ((v - min) / (max - min)) * 100 : 100}%`);
  });
  slider.addEventListener("change", () => void run("set_settings", { patch: { budget: Number(slider.value) } }));
}

function cmp(a: Month, b: Month): number {
  return a.year * 12 + a.month - (b.year * 12 + b.month);
}

function sample<T>(xs: T[], n: number): T[] {
  if (xs.length <= n) return xs;
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(xs[Math.round((i * (xs.length - 1)) / (n - 1))]);
  return out;
}

/** This month's planned payment for a debt on the chosen plan. */
function plannedPayment(d: Debt): number {
  const p = plan();
  if (p.order[0] === d.id) {
    const others = view.minTotal - d.minPayment;
    return Math.max(d.minPayment, Math.min(d.balance, view.book.settings.budget - others));
  }
  return Math.min(d.minPayment, d.balance);
}

function renderDebts(): void {
  const b = view.book;
  const p = plan();
  const extra = b.settings.budget - view.minTotal;
  $("debt-summary").innerHTML = `
    <div class="stat"><small>Total</small><b>${money(view.owed)}</b></div>
    <div class="stat"><small>Minimums</small><b>${money(view.minTotal)}</b></div>
    <div class="stat amber"><small>Extra</small><b>${extra >= 0 ? "+" + money(extra) : money(extra)}</b></div>`;
  $("debt-label").textContent = b.debts.length ? `Payoff order · ${STRAT_NAME[b.settings.strategy]}` : "";

  if (b.debts.length === 0) {
    $("debt-list").innerHTML = `<div class="empty"><b>No debts yet</b>Add credit cards, loans or anything else you owe.</div>`;
    return;
  }
  const custom = b.settings.strategy === "custom";
  const active = p.order.map((id) => b.debts.find((d) => d.id === id)).filter((d): d is Debt => !!d);
  const done = b.debts.filter((d) => d.balance <= 0);
  const rows = active.map((d, i) => {
    const po = p.payoffs.find((x) => x.debtId === d.id);
    const progress = d.startBalance > 0 ? Math.round(((d.startBalance - d.balance) / d.startBalance) * 100) : 0;
    const meta = `${fmtApr(d.apr)} APR · min ${money(d.minPayment)}${i === 0 ? ` · paying ${money(plannedPayment(d))}` : ""}`;
    const movers = custom
      ? `<div class="movers"><button class="mover" data-move="-1" data-id="${d.id}" aria-label="Move ${esc(d.name)} up" ${i === 0 ? "disabled" : ""}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg></button><button class="mover" data-move="1" data-id="${d.id}" aria-label="Move ${esc(d.name)} down" ${i === active.length - 1 ? "disabled" : ""}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></div>`
      : "";
    return `<div class="debt ${i === 0 ? "first" : ""}" data-debt="${d.id}" role="button" tabindex="0" aria-label="Edit ${esc(d.name)}">
      <div class="debt-row">
        <div class="badge">${i + 1}</div>
        <div class="debt-main"><b>${esc(d.name)}</b><small>${meta}</small></div>
        <div class="debt-amt"><b>${money(d.balance)}</b><small>${po?.month ? monthName(po.month) : "Not on this budget"}</small></div>
        ${movers}
      </div>
      <div class="track"><span style="width:${progress}%"></span></div>
    </div>`;
  });
  const doneRows = done.map(
    (d) => `<div class="debt done" data-debt="${d.id}" role="button" tabindex="0" aria-label="Edit ${esc(d.name)}">
      <div class="debt-row">
        <div class="badge"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M5 12l4 4 10-10"/></svg></div>
        <div class="debt-main"><b>${esc(d.name)}</b><small>Paid off · ${money(d.startBalance)}</small></div>
      </div>
    </div>`,
  );
  $("debt-list").innerHTML = rows.join("") + doneRows.join("");
}

function fmtApr(apr: number): string {
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(apr)}%`;
}

function renderPayments(): void {
  const pays = [...view.book.payments].sort((a, b) => b.dateMs - a.dateMs);
  $("pay-summary").innerHTML = `<div><small>Paid so far</small><b>${money(view.paid)}</b></div><div style="text-align:right"><small>Payments</small><b>${pays.length}</b></div>`;
  if (!pays.length) {
    $("pay-list").innerHTML = `<div class="empty"><b>No payments logged yet</b>Each time you pay a debt, log it here. Balances and your plan update straight away.</div>`;
    return;
  }
  const groups = new Map<string, Payment[]>();
  for (const p of pays) {
    const d = new Date(p.dateMs);
    const k = `${d.getFullYear()}-${d.getMonth()}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(p);
  }
  const fmtMonth = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" });
  const fmtDow = new Intl.DateTimeFormat(locale, { weekday: "short" });
  let html = "";
  for (const list of groups.values()) {
    const d0 = new Date(list[0].dateMs);
    const sum = list.reduce((s, p) => s + p.amount, 0);
    html += `<div class="month-head"><span>${fmtMonth.format(d0)}</span><span>${money(sum, 2)}</span></div>`;
    for (const p of list) {
      const d = new Date(p.dateMs);
      html += `<button class="pay" data-pay="${p.id}">
        <div class="day"><b>${d.getDate()}</b>${fmtDow.format(d)}</div>
        <div class="debt-main"><b>${esc(debtName(p.debtId))}</b><small>${p.note ? esc(p.note) : "Payment"}</small></div>
        <div class="debt-amt"><b>${money(p.amount, 2)}</b></div>
      </button>`;
    }
  }
  $("pay-list").innerHTML = html;
}

// ---- Sheets -----------------------------------------------------------------------------

function openSheet(html: string): HTMLElement {
  const s = $("sheet");
  s.innerHTML = html;
  s.hidden = false;
  $("scrim").hidden = false;
  return s;
}

function closeSheet(): void {
  $("sheet").hidden = true;
  $("scrim").hidden = true;
  $("sheet").innerHTML = "";
}

function debtSheet(d?: Debt): void {
  let kind: Kind = d?.kind ?? "credit_card";
  const s = openSheet(`
    <h3>${d ? "Edit debt" : "Add a debt"}</h3>
    <label class="field">Name<input id="f-name" maxlength="60" placeholder="e.g. Visa card" value="${d ? esc(d.name) : ""}" /></label>
    <div class="chips" role="group" aria-label="Type">${KINDS.map(([k, label]) => `<button class="chip" data-kind="${k}" aria-pressed="${k === kind}">${label}</button>`).join("")}</div>
    <label class="field">Balance owed<input id="f-bal" inputmode="decimal" placeholder="0" value="${d ? plainAmount(d.balance) : ""}" /></label>
    <div class="row2">
      <label class="field">Interest (APR %)<input id="f-apr" inputmode="decimal" placeholder="0" value="${d ? String(d.apr).replace(".", (1.5).toLocaleString(locale).includes(",") ? "," : ".") : ""}" /></label>
      <label class="field">Minimum payment<input id="f-min" inputmode="decimal" placeholder="0" value="${d ? plainAmount(d.minPayment) : ""}" /></label>
    </div>
    <div class="sheet-actions">
      ${d ? `<button class="text-btn" id="f-delete">Delete</button>` : ""}
      <button class="solid-btn" id="f-save">${d ? "Save" : "Add debt"}</button>
    </div>`);
  s.querySelectorAll<HTMLButtonElement>("[data-kind]").forEach((btn) =>
    btn.addEventListener("click", () => {
      kind = btn.dataset.kind as Kind;
      s.querySelectorAll("[data-kind]").forEach((x) => x.setAttribute("aria-pressed", String(x === btn)));
      const name = $<HTMLInputElement>("f-name");
      if (!name.value.trim()) name.placeholder = btn.textContent || "";
    }),
  );
  $("f-save").addEventListener("click", async () => {
    const name = $<HTMLInputElement>("f-name").value.trim() || KINDS.find((k) => k[0] === kind)![1];
    const balance = parseMoney($<HTMLInputElement>("f-bal").value);
    const apr = parseMoney($<HTMLInputElement>("f-apr").value || "0") / 100;
    const minPayment = parseMoney($<HTMLInputElement>("f-min").value || "0");
    if (!Number.isFinite(balance) || balance <= 0) return toast("Enter what you owe on this debt");
    if (!Number.isFinite(apr) || apr < 0 || apr > 200) return toast("Enter the interest rate as a percent, e.g. 19.9");
    if (!Number.isFinite(minPayment) || minPayment < 0) return toast("Enter the minimum monthly payment");
    const debt: Debt = {
      id: d?.id ?? newId(),
      name,
      kind,
      balance,
      startBalance: d?.startBalance ?? balance,
      apr,
      minPayment,
      createdMs: d?.createdMs ?? Date.now(),
    };
    if (await run("save_debt", { debt })) {
      closeSheet();
      toast(d ? "Saved" : `${name} added to your plan`);
    }
  });
  if (d) {
    $("f-delete").addEventListener("click", () => confirmSheet(`Delete ${esc(d.name)}?`, "Its logged payments are removed too.", "Delete", async () => {
      if (await run("delete_debt", { id: d.id })) closeSheet();
    }));
  }
}

function confirmSheet(title: string, body: string, action: string, go: () => void): void {
  openSheet(`<h3>${title}</h3><p class="hint" style="font-size:14px;margin:0 0 16px">${body}</p>
    <div class="sheet-actions"><button class="text-btn" id="c-cancel" style="color:var(--ink)">Cancel</button><button class="solid-btn" id="c-go" style="background:var(--red)">${action}</button></div>`);
  $("c-cancel").addEventListener("click", closeSheet);
  $("c-go").addEventListener("click", go);
}

function paymentSheet(preselect?: string): void {
  const active = plan().order.map((id) => view.book.debts.find((d) => d.id === id)).filter((d): d is Debt => !!d);
  if (!active.length) return toast(view.book.debts.length ? "Every debt is paid off" : "Add a debt first");
  let debtId = preselect && active.some((d) => d.id === preselect) ? preselect : active[0].id;
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const amountFor = (id: string) => plainAmount(plannedPayment(active.find((d) => d.id === id)!));
  const s = openSheet(`
    <h3>Log a payment</h3>
    <div class="chips" role="group" aria-label="Debt">${active.map((d) => `<button class="chip" data-pick="${d.id}" aria-pressed="${d.id === debtId}">${esc(d.name)}</button>`).join("")}</div>
    <div class="row2">
      <label class="field">Amount<input id="p-amt" inputmode="decimal" value="${amountFor(debtId)}" /></label>
      <label class="field">Date<input id="p-date" type="date" value="${iso}" max="${iso}" /></label>
    </div>
    <label class="field">Note (optional)<input id="p-note" maxlength="80" placeholder="e.g. Extra from bonus" /></label>
    <div class="sheet-actions"><button class="solid-btn" id="p-save">Log payment</button></div>`);
  s.querySelectorAll<HTMLButtonElement>("[data-pick]").forEach((btn) =>
    btn.addEventListener("click", () => {
      debtId = btn.dataset.pick!;
      s.querySelectorAll("[data-pick]").forEach((x) => x.setAttribute("aria-pressed", String(x === btn)));
      $<HTMLInputElement>("p-amt").value = amountFor(debtId);
    }),
  );
  $("p-save").addEventListener("click", async () => {
    const amount = parseMoney($<HTMLInputElement>("p-amt").value);
    if (!Number.isFinite(amount) || amount <= 0) return toast("Enter the amount you paid");
    const dv = $<HTMLInputElement>("p-date").value;
    const [y, m, dd] = dv ? dv.split("-").map(Number) : [today.getFullYear(), today.getMonth() + 1, today.getDate()];
    const dateMs = new Date(y, m - 1, dd, 12).getTime();
    const before = view.book.debts.find((d) => d.id === debtId)!;
    const payment: Payment = { id: newId(), debtId, amount, dateMs, note: $<HTMLInputElement>("p-note").value.trim() };
    if (await run("log_payment", { payment })) {
      closeSheet();
      noteGoodMoment();
      const after = view.book.debts.find((d) => d.id === debtId);
      if (before.balance > 0 && after && after.balance === 0) {
        confetti();
        toast(`${after.name} is paid off!`, 3600);
        noteGoodMoment(2);
        window.setTimeout(() => askIfDue(4), 3800);
      } else {
        toast(`Logged ${money(amount, 2)} on ${before.name}`);
      }
    }
  });
}

function paymentDetail(p: Payment): void {
  const d = new Date(p.dateMs);
  openSheet(`<h3>${money(p.amount, 2)} on ${esc(debtName(p.debtId))}</h3>
    <p class="hint" style="font-size:14px;margin:0 0 16px">${new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(d)}${p.note ? " · " + esc(p.note) : ""}</p>
    <div class="sheet-actions"><button class="text-btn" id="x-del">Remove payment</button><button class="solid-btn" id="x-ok">Done</button></div>`);
  $("x-ok").addEventListener("click", closeSheet);
  $("x-del").addEventListener("click", async () => {
    if (await run("delete_payment", { id: p.id })) {
      closeSheet();
      toast("Payment removed; the balance is back");
    }
  });
}

function budgetSheet(): void {
  openSheet(`<h3>Monthly budget</h3>
    <p class="hint" style="font-size:14px;margin:0 0 12px">What you can put towards all your debts each month. Your minimums add up to ${money(view.minTotal)}.</p>
    <label class="field">Amount<input id="b-amt" inputmode="decimal" value="${plainAmount(view.book.settings.budget)}" /></label>
    <div class="sheet-actions"><button class="solid-btn" id="b-save">Save</button></div>`);
  const input = $<HTMLInputElement>("b-amt");
  input.focus();
  input.select();
  $("b-save").addEventListener("click", async () => {
    const v = parseMoney(input.value);
    if (!Number.isFinite(v) || v < 0) return toast("Enter an amount");
    if (await run("set_settings", { patch: { budget: v } })) closeSheet();
  });
}

function settingsSheet(): void {
  const opts = [...new Set([currency, ...CURRENCIES])]
    .map((c) => `<option value="${c}" ${c === currency ? "selected" : ""}>${c}</option>`)
    .join("");
  openSheet(`<h3>Settings</h3>
    <label class="field">Currency<select id="s-cur">${opts}</select></label>
    ${onMobile ? `<button class="set-row" id="s-export">Share your plan<small>CSV for any spreadsheet</small></button>` : ""}
    <button class="set-row danger" id="s-reset">Start over<small>Deletes every debt and payment</small></button>
    <p class="hint" style="margin:16px 4px 0;line-height:1.5">Your debts and payments stay on this phone. Snowball has no accounts and never asks for bank logins. Snowball is a planning tool, not financial advice.</p>`);
  $<HTMLSelectElement>("s-cur").addEventListener("change", (e) => void run("set_settings", { patch: { currency: (e.target as HTMLSelectElement).value } }));
  $("s-reset").addEventListener("click", () =>
    confirmSheet("Start over?", "Every debt and logged payment is deleted from this phone.", "Delete everything", async () => {
      if (await run("reset")) closeSheet();
    }),
  );
  if (onMobile)
    $("s-export").addEventListener("click", async () => {
      try {
        const path = await call<string>("export_csv", { first: firstMonth() });
        await share([path], "text/csv", "Snowball payoff plan");
      } catch (e) {
        toast(String(e));
      }
    });
}

// ---- Events -----------------------------------------------------------------------------

function wire(): void {
  document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab as typeof tab)));
  $("scrim").addEventListener("click", closeSheet);
  $("btn-add-debt").addEventListener("click", () => debtSheet());
  $("btn-log-2").addEventListener("click", () => paymentSheet());
  $("btn-log-3").addEventListener("click", () => paymentSheet());
  $("btn-settings").addEventListener("click", settingsSheet);

  document.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const strat = t.closest<HTMLElement>("[data-strategy]");
    if (strat) {
      const s = strat.dataset.strategy as Strategy;
      if (s !== view.book.settings.strategy) void run("set_settings", { patch: { strategy: s } }).then(() => s === "custom" && toast("Set your order with the arrows on the Debts tab"));
      return;
    }
    if (t.closest("[data-act=add-debt]")) return debtSheet();
    if (t.closest("#budget-amt")) return budgetSheet();
    const mover = t.closest<HTMLButtonElement>("[data-move]");
    if (mover) {
      e.stopPropagation();
      void run("move_debt", { id: mover.dataset.id, by: Number(mover.dataset.move) });
      return;
    }
    const debt = t.closest<HTMLElement>("[data-debt]");
    if (debt) {
      const d = view.book.debts.find((x) => x.id === debt.dataset.debt);
      if (d) debtSheet(d);
      return;
    }
    const pay = t.closest<HTMLElement>("[data-pay]");
    if (pay) {
      const p = view.book.payments.find((x) => x.id === pay.dataset.pay);
      if (p) paymentDetail(p);
    }
  });

  // Android back: close a sheet first, then go back to the Plan tab.
  history.replaceState({ root: true }, "");
  history.pushState({}, "");
  window.addEventListener("popstate", () => {
    if (!$("sheet").hidden) closeSheet();
    else if (tab !== "plan") showTab("plan");
    else {
      history.back();
      return;
    }
    history.pushState({}, "");
  });
}

async function start(): Promise<void> {
  wire();
  void setupChrome("#e6ece7", false);
  if (inApp) {
    setView(await call<View>("state", { first: firstMonth() }));
  } else {
    // Browser preview (npm run dev): a sample book worked out by the Rust engine.
    const sample = (await import("./sample-view.json")).default as unknown as View;
    setView(sample);
  }
  const want = new URLSearchParams(location.search).get("tab");
  if (want === "debts" || want === "payments") showTab(want);
}

void start();
