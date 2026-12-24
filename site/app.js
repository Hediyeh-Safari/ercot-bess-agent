"use strict";
const $ = (id) => document.getElementById(id);
const HUBS = { HB_WEST: "West", HB_NORTH: "North", HB_SOUTH: "South", HB_HOUSTON: "Houston", HB_PAN: "Panhandle" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const usd = (v, digits = 2) => (v < 0 ? "−$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const pct = (v) => Math.round(v * 100) + "%";
const longDate = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const UNIT = "$ per kW of battery power, per month";

let data, plan, current = "earn";
let cost = 250, upkeep = 10; // starting values for the payback question; the visitor changes them

const pick = (o) => data.runs.find((r) => Object.entries({ strategy: "spike_aware", ...o }).every(([k, v]) => r[k] === v));
const state = () => ({ hub: $("hub").value, year: +$("year").value, hours: +$("hours").value });
const place = (s) => `${s.hours}-hour battery at the ${HUBS[s.hub]} hub`;

const QUESTIONS = {
  earn: ["How much would it have earned?", (s) => {
    const r = pick(s);
    return {
      headline: `About ${usd(r.revenue)} per kW each month in ${s.year}`,
      detail: `A 100 MW, ${place(s)} would have made roughly ${usd(r.revenue * r.days / 365 * 12 / 10, 1)} million over ${r.days} days, running ${r.cycles.toFixed(1)} full cycles a day.`,
      unit: "$ per kW earned in each month",
      bars: r.months.map((v, i) => ({ name: MONTHS[i], value: v, on: v === Math.max(...r.months) })),
      note: r.days < 360 ? "The last month is not complete." : "",
    };
  }],
  max: ["How close is that to the maximum?", (s) => {
    const names = { ceiling: "Perfect foresight", spike_aware: "Plan + price spikes", follow_day_ahead: "Fixed daily plan", day_ahead: "Sold a day ahead" };
    const all = Object.keys(names).map((k) => pick({ ...s, strategy: k }));
    return {
      headline: `It captures ${pct(all[1].revenue / all[0].revenue)} of the perfect result`,
      detail: "Perfect foresight knows every price in advance, so nobody can reach it. The other three use only information available at the time.",
      bars: all.map((r) => ({ name: names[r.strategy], value: r.revenue, on: r.strategy === "spike_aware" })),
      note: "The highlighted strategy follows day-ahead prices and breaks away when real-time prices move more than $200/MWh from them.",
    };
  }],
  hub: ["Which hub pays the most?", (s) => {
    const all = data.hubs.map((hub) => pick({ ...s, hub })).sort((a, b) => b.revenue - a.revenue);
    return {
      headline: `${HUBS[all[0].hub]} paid the most in ${s.year}`,
      detail: `A ${s.hours}-hour battery there earned ${pct(all[0].revenue / all.at(-1).revenue - 1)} more than at ${HUBS[all.at(-1).hub]}, the lowest hub.`,
      bars: all.map((r) => ({ name: HUBS[r.hub], value: r.revenue, on: r.hub === s.hub })),
      note: "Your selected hub is highlighted.",
    };
  }],
  hours: ["Is a 1, 2 or 4-hour battery better?", (s) => {
    const all = [1, 2, 4].map((hours) => pick({ ...s, hours }));
    const [, two, four] = all;
    return {
      headline: `4 hours earns ${pct(four.revenue / two.revenue - 1)} more than 2 hours`,
      detail: `It also needs twice the storage. Per kWh of storage, 4 hours earned ${usd(four.revenue / 4)} a month and 2 hours earned ${usd(two.revenue / 2)}.`,
      bars: all.map((r) => ({ name: r.hours + (r.hours === 1 ? " hour" : " hours"), value: r.revenue, on: r.hours === s.hours })),
      note: "The better choice depends on what the extra storage costs.",
    };
  }],
  trend: ["Is revenue rising or falling?", (s) => {
    const all = data.years.map((year) => pick({ ...s, year }));
    const change = all.at(-1).revenue / all[0].revenue - 1;
    return {
      headline: `Down ${pct(-change)} since ${data.years[0]}`,
      detail: `Monthly revenue for a ${place(s)}, by year.`,
      bars: all.map((r) => ({ name: r.year, value: r.revenue, on: r.year === s.year })),
      note: `${data.years.at(-1)} runs to ${longDate(data.last_day)}.`,
    };
  }],
  days: ["Does it depend on a few big days?", (s) => {
    const r = pick(s);
    return {
      headline: `The best 5% of days made ${pct(r.best_days_share)} of the revenue`,
      detail: "A battery that was out of service on those days would have missed that share. These were the three best.",
      unit: "$ per kW earned in one day",
      bars: Object.entries(r.top_days).map(([d, v]) => ({ name: longDate(d).replace(/ \d+$/, ""), value: v, on: true })),
    };
  }],
  services: ["What do ancillary services pay?", (s) => {
    const a = data.ancillary.find((x) => x.year === s.year);
    const names = { REGUP: "Regulation up", REGDN: "Regulation down", RRS: "Responsive reserve", ECRS: "Contingency reserve", NSPIN: "Non-spinning reserve" };
    const rows = Object.entries(a.per_kw_month).sort((x, y) => y[1] - x[1]);
    return {
      headline: `${names[rows[0][0]]} paid the most in ${s.year}`,
      detail: "The grid operator pays batteries to stand ready. This is what 1 kW would get if it were sold day-ahead in every hour of the year.",
      bars: rows.map(([k, v]) => ({ name: names[k], value: v, on: k === rows[0][0] })),
      note: "Do not add this to energy revenue: the same capacity cannot always do both. Each service also needs energy held in reserve, which limits short batteries.",
    };
  }],
  fade: ["What happens as the battery ages?", (s) => {
    const all = [2, 1.8, 1.6, 1.4, 1.2].map((hours) => pick({ ...s, hours }));
    return {
      headline: `At 80% capacity it earns ${pct(1 - all[2].revenue / all[0].revenue)} less`,
      detail: `In my field study, two years of data from a real grid battery showed 4.0 to 4.9% capacity loss a year. At that pace it reaches 80% after four to five years.`,
      bars: all.map((r) => ({ name: `${Math.round(r.hours * 50)}% left`, value: r.revenue, on: r.hours === 2 })),
      note: `Shown for a battery that starts with 2 hours, on ${s.year} prices.`,
    };
  }],
  payback: ["How long until it pays for itself?", (s) => {
    const r = pick(s);
    const yearly = r.revenue * 12 - upkeep, price = cost * s.hours;
    const years = price / yearly;
    return {
      inputs: true,
      headline: yearly <= 0 ? "At these costs it never pays back" : `About ${years < 100 ? years.toFixed(0) : "100+"} years on energy revenue alone`,
      detail: `You would pay ${usd(price, 0)} per kW and keep ${usd(yearly, 0)} per kW each year, if every year looked like ${s.year}.`,
      unit: "$ per kW",
      bars: [{ name: "Purchase price", value: price }, { name: "Kept per year", value: Math.max(yearly, 0), on: true }],
      digits: 0,
      note: "The two costs are examples. Type your own. Tax credits, financing, ancillary services and ageing are left out.",
    };
  }],
  plan: ["What should it do on the next day?", (s) => {
    const p = plan.find((x) => x.hub === s.hub);
    const [m, d, y] = p.delivery_day.split("/");
    const list = (action) => p.schedule.filter((x) => x.action === action);
    const span = (rows) => rows.map((x) => `${x.hour_ending - 1}:00`).join(", ");
    const day = longDate(`${y}-${m}-${d}`);
    if (!p.schedule.length) return { headline: `Stay idle on ${day}`, detail: "The price gap does not cover losses and wear.", bars: [] };
    return {
      headline: `Expected revenue: ${usd(p.expected_revenue_usd, 0)} on ${day}`,
      detail: `Charge in the hours starting ${span(list("charge"))}. Discharge in the hours starting ${span(list("discharge"))}.`,
      unit: "Day-ahead price in each active hour, $ per MWh",
      bars: p.schedule.map((x) => ({ name: `${x.hour_ending - 1}:00 ${x.action}`, value: x.price, on: x.action === "discharge" })),
      note: "For a 100 MW, 2-hour battery that starts empty, on ERCOT's published day-ahead prices. Texas time. A plan to review, not an order.",
    };
  }],
};

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function drawBars({ bars, unit = UNIT, digits = 2 }) {
  if (!bars.length) return [];
  const top = Math.max(...bars.map((b) => b.value), 0.0001);
  return [el("p", { className: "unit", textContent: unit }), el("div", { className: "bars" }, ...bars.map((b) => {
    const fill = el("i");
    fill.style.width = Math.max(b.value, 0) / top * 100 + "%";
    return el("div", { className: "bar" + (b.on ? " on" : ""), title: `${b.name}: ${usd(b.value, digits)}` },
      el("span", { textContent: b.name }), el("div", {}, fill), el("b", { textContent: usd(b.value, digits) }));
  }))];
}

function costInput(label, value, set) {
  const input = el("input", { type: "number", min: 0, step: 5, value });
  input.addEventListener("input", () => { set(Math.max(0, +input.value || 0)); show(false); });
  return el("label", {}, label, input);
}

function show(newInputs = true) {
  const a = QUESTIONS[current][1](state());
  $("headline").textContent = a.headline;
  $("detail").textContent = a.detail;
  $("note").textContent = a.note || "";
  $("chart").replaceChildren(...drawBars(a));
  if (newInputs) $("inputs").replaceChildren(...(a.inputs ? [
    costInput("Installed cost, $ per kWh", cost, (v) => { cost = v; }),
    costInput("Yearly upkeep, $ per kW", upkeep, (v) => { upkeep = v; })] : []));
  for (const b of $("questions").children) b.setAttribute("aria-pressed", b.dataset.key === current);
}

function setUpChat() {
  const { api, contact } = window.BESS_CONFIG;
  $("contact").href = contact;
  const status = (text) => { $("status").textContent = text; };
  const left = (n) => status(n === 1 ? "1 AI question left." : `${n} AI questions left.`);
  if (!api) {
    $("send").disabled = true;
    status("The AI chat is not open yet. The questions above work now.");
    return;
  }
  const messages = {
    limit: "You have used your 3 AI questions. Contact Hediyeh for an access code to ask more.",
    code_used: "This access code has no questions left. Contact Hediyeh for a new one.",
    bad_code: "That access code is not valid. Check it, or leave the field empty.",
    closed: "The chat has reached its budget for this month. The questions above still work.",
  };
  fetch(api + "/status").then((r) => r.json()).then((r) => left(r.left)).catch(() => status("The chat is not answering right now."));
  $("ask").addEventListener("submit", async (event) => {
    event.preventDefault();
    const question = $("question").value.trim();
    if (!question) return status("Type a question first.");
    $("send").disabled = true;
    $("reply").textContent = "";
    status("Reading the data…");
    try {
      const response = await fetch(api + "/ask", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ question, code: $("code").value.trim() }),
      });
      const r = await response.json();
      if (r.answer) { $("reply").textContent = r.answer; left(r.left); }
      else status(messages[r.error] || "Something went wrong. This question was not counted. Please try again.");
    } catch {
      status("The chat did not answer. Please try again.");
    }
    $("send").disabled = false;
  });
}

async function start() {
  [data, plan] = await Promise.all(["results", "plan"].map((n) => fetch(`data/${n}.json`).then((r) => r.json())));
  $("last-day").textContent = longDate(data.last_day);
  $("hub").append(...data.hubs.map((h) => new Option(HUBS[h], h)));
  $("year").append(...data.years.map((y) => new Option(y)));
  $("hours").append(...[1, 2, 4].map((h) => new Option(h === 1 ? "1 hour" : `${h} hours`, h)));
  $("hub").value = "HB_WEST"; $("year").value = data.years.at(-1); $("hours").value = 2;
  $("questions").append(...Object.entries(QUESTIONS).map(([key, [text]]) => {
    const b = el("button", { type: "button", textContent: text });
    b.dataset.key = key;
    b.addEventListener("click", () => { current = key; show(); });
    return b;
  }));
  for (const id of ["hub", "year", "hours"]) $(id).addEventListener("change", () => show());
  show();
}
setUpChat();
start().catch(() => { $("headline").textContent = "The data did not load. Please refresh the page."; });
