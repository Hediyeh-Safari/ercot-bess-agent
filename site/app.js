import { HUBS, longDate, makeQuestions, pct, usd } from "./questions.js";

const $ = (id) => document.getElementById(id);
const EXAMPLES = { cost: 250, upkeep: 10, size: 50, toll: 3 }; // the visitor can change these
const LABELS = {
  cost: "Installed cost, $ per kWh", upkeep: "Yearly upkeep, $ per kW",
  size: "Battery size, MW", toll: "Contract price, $ per kW per month",
};
const UNIT = "$ per kW of battery power, per month";

let groups, group = "Revenue", current = "earn";
const values = { ...EXAMPLES };
const state = () => ({ hub: $("hub").value, year: +$("year").value, hours: +$("hours").value });

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function drawBars({ bars, unit = UNIT, digits = 2, percent, plain }) {
  if (!bars.length) return [];
  const write = (v) => (percent ? pct(v) : plain ? v.toFixed(digits) : usd(v, digits));
  const top = Math.max(...bars.map((b) => b.value), 0.0001);
  return [el("p", { className: "unit", textContent: unit }), el("div", { className: bars.length > 12 ? "bars tight" : "bars" }, ...bars.map((b) => {
    const fill = el("i");
    fill.style.width = Math.max(b.value, 0) / top * 100 + "%";
    return el("div", { className: "bar" + (b.on ? " on" : ""), title: `${b.name}: ${write(b.value)}` },
      el("span", { textContent: b.name }), el("div", {}, fill), el("b", { textContent: write(b.value) }));
  }))];
}

function numberInput(key) {
  const input = el("input", { type: "number", min: 0, step: "any", value: values[key], id: "in-" + key });
  input.addEventListener("input", () => { values[key] = Math.max(0, +input.value || 0); show(false); });
  return el("label", {}, LABELS[key], input);
}

function show(newInputs = true) {
  const a = groups[group][current][1](state(), values);
  $("headline").textContent = a.headline;
  $("detail").textContent = a.detail;
  $("note").textContent = a.note || "";
  $("chart").replaceChildren(...drawBars(a));
  if (newInputs) $("inputs").replaceChildren(...(a.inputs || []).map(numberInput));
  for (const b of $("questions").children) b.setAttribute("aria-pressed", b.dataset.key === current);
}

function openGroup(name) {
  group = name;
  current = Object.keys(groups[name])[0];
  for (const b of $("groups").children) b.setAttribute("aria-pressed", b.textContent === name);
  $("questions").replaceChildren(...Object.entries(groups[name]).map(([key, [text]]) => {
    const b = el("button", { type: "button", textContent: text });
    b.dataset.key = key;
    b.addEventListener("click", () => { current = key; show(); });
    return b;
  }));
  show();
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
  const [data, plan] = await Promise.all(["results", "plan"].map((n) => fetch(`data/${n}.json`).then((r) => r.json())));
  groups = makeQuestions(data, plan);
  $("last-day").textContent = longDate(data.last_day);
  $("hub").append(...data.hubs.map((h) => new Option(HUBS[h], h)));
  $("year").append(...data.years.map((y) => new Option(y)));
  $("hours").append(...[1, 2, 4].map((h) => new Option(h === 1 ? "1 hour" : `${h} hours`, h)));
  $("hub").value = "HB_WEST"; $("year").value = data.years.at(-1); $("hours").value = 2;
  $("groups").append(...Object.keys(groups).map((name) => {
    const b = el("button", { type: "button", textContent: name });
    b.addEventListener("click", () => openGroup(name));
    return b;
  }));
  for (const id of ["hub", "year", "hours"]) $(id).addEventListener("change", () => show());
  openGroup(group);
}
setUpChat();
start().catch(() => { $("headline").textContent = "The data did not load. Please refresh the page."; });
