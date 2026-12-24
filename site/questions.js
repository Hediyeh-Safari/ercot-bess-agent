// The 50 ready questions. Each one turns precomputed results into a headline, a sentence and bars.
export const HUBS = { HB_WEST: "West", HB_NORTH: "North", HB_SOUTH: "South", HB_HOUSTON: "Houston", HB_PAN: "Panhandle" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const STRATEGY = { ceiling: "Perfect foresight", spike_aware: "Plan + price spikes", follow_day_ahead: "Fixed daily plan", day_ahead: "Sold a day ahead" };
const SERVICE = { REGUP: "Regulation up", REGDN: "Regulation down", RRS: "Responsive reserve", ECRS: "Contingency reserve", NSPIN: "Non-spinning reserve" };
const MWH = "$ per MWh", DAY = "$ per kW in one day";

export const usd = (v, digits = 2) => (v < 0 ? "−$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const pct = (v) => Math.round(v * 100) + "%";
export const longDate = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const dayMonth = (iso) => longDate(iso).replace(/ \d+$/, "");
const clock = (hourEnding) => `${hourEnding - 1}:00`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const sum = (list) => list.reduce((a, b) => a + b, 0);
const mean = (list) => sum(list) / list.length;
const most = (list, value) => list.reduce((a, b) => (value(b) > value(a) ? b : a));
const least = (list, value) => most(list, (x) => -value(x));
const change = (now, before) => (now >= before ? `${pct(now / before - 1)} more` : `${pct(1 - now / before)} less`);
const moved = (now, before) => (now >= before ? `Up ${pct(now / before - 1)}` : `Down ${pct(1 - now / before)}`);

export function makeQuestions(data, plan) {
  const years = data.years, first = years[0], last = years.at(-1), hubs = data.hubs;
  const pick = ({ strategy = "spike_aware", efficiency, wear_cost, hub, year, hours }) => data.runs.find((r) =>
    r.hub === hub && r.year === year && r.hours === hours && r.strategy === strategy
    && r.efficiency === efficiency && r.wear_cost === wear_cost);
  const market = (s) => data.markets.find((m) => m.hub === s.hub && m.year === s.year);
  const service = (year) => data.ancillary.find((a) => a.year === year);
  const monthsIn = (r) => r.days / 365 * 12;
  const place = (s) => `${s.hours}-hour battery at the ${HUBS[s.hub]} hub`;
  const byYear = (s) => years.map((year) => pick({ ...s, year }));
  const byHub = (s) => hubs.map((hub) => pick({ ...s, hub }));
  const byHours = (s) => [1, 2, 4].map((hours) => pick({ ...s, hours }));
  const share = (r) => r.revenue / pick({ ...r, strategy: "ceiling" }).revenue;
  const hourName = (h) => plural(h, "hour");
  const partial = (s) => (s.year === last ? `${last} runs to ${longDate(data.last_day)}.` : "");
  const yearBars = (s, value) => years.map((year) => ({ name: year, value: value(year), on: year === s.year }));
  const nextDay = (s) => plan.find((p) => p.hub === s.hub);
  const deliveryDay = (p) => { const [m, d, y] = p.delivery_day.split("/"); return longDate(`${y}-${m}-${d}`); };
  const two = (s) => ({ ...s, hours: 2 });
  const hourBars = (values, on) => values.map((v, i) => ({ name: clock(i + 1), value: v, on: on(v, i) }));
  const late = "The last month is incomplete.";

  const groups = {
    Revenue: {
      earn: ["How much would it have earned?", (s) => {
        const r = pick(s);
        return { headline: `About ${usd(r.revenue)} per kW each month in ${s.year}`,
          detail: `A 100 MW, ${place(s)} would have made roughly ${usd(r.revenue * monthsIn(r) / 10, 1)} million over ${r.days} days, running ${r.cycles.toFixed(1)} full cycles a day.`,
          unit: "$ per kW earned in each month", bars: r.months.map((v, i) => ({ name: MONTHS[i], value: v, on: v === Math.max(...r.months) })), note: partial(s) };
      }],
      best_month: ["Which month was the best?", (s) => {
        const r = pick(s), list = r.months.map((v, i) => ({ name: LONG[i], value: v })).sort((a, b) => b.value - a.value);
        return { headline: `${list[0].name} was the best month of ${s.year}`,
          detail: `It brought ${usd(list[0].value)} per kW, which is ${pct(list[0].value / sum(r.months))} of the year's revenue.`,
          unit: "$ per kW, five best months", bars: list.slice(0, 5).map((b, i) => ({ ...b, on: i === 0 })), note: partial(s) };
      }],
      worst_month: ["Which month was the weakest?", (s) => {
        const r = pick(s), full = s.year === last ? r.months.slice(0, -1) : r.months;
        const list = full.map((v, i) => ({ name: LONG[i], value: v })).sort((a, b) => a.value - b.value);
        return { headline: `${list[0].name} was the weakest month of ${s.year}`,
          detail: `It brought ${usd(list[0].value)} per kW. The average month brought ${usd(mean(full))}.`,
          unit: "$ per kW, five weakest months", bars: list.slice(0, 5).map((b, i) => ({ ...b, on: i === 0 })), note: s.year === last ? "The incomplete last month is left out." : "" };
      }],
      season: ["Which season pays the most?", (s) => {
        const m = pick(s).months, avg = (list) => mean(list.map((i) => m[i]));
        const list = [["Winter (Jan, Feb, Dec)", [0, 1, 11]], ["Spring (Mar to May)", [2, 3, 4]], ["Summer (Jun to Aug)", [5, 6, 7]], ["Autumn (Sep to Nov)", [8, 9, 10]]].map(([name, i]) => ({ name, value: avg(i) }));
        const top = most(list, (b) => b.value);
        return { headline: `${top.name.split(" ")[0]} paid the most in ${s.year}`, detail: `An average month in that season brought ${usd(top.value)} per kW.`,
          unit: "$ per kW in an average month", bars: list.map((b) => ({ ...b, on: b === top })), note: s.year === last ? "December is incomplete, which lowers the winter figure." : "" };
      }],
      trend: ["Is revenue rising or falling?", (s) => {
        const all = byYear(s);
        return { headline: `${moved(all.at(-1).revenue, all[0].revenue)} since ${first}`, detail: `Average monthly revenue for a ${place(s)}, by year.`,
          bars: all.map((r) => ({ name: r.year, value: r.revenue, on: r.year === s.year })), note: partial({ year: last }) };
      }],
      after_wear: ["What is left after battery wear?", (s) => {
        const r = pick(s);
        return { headline: `${usd(r.net)} of every ${usd(r.revenue)} is left`, detail: "Each MWh sold ages the battery. This study counts $10 of wear per MWh sold, which is an assumption.",
          bars: [{ name: "Revenue", value: r.revenue }, { name: "After wear", value: r.net, on: true }] };
      }],
      weekend: ["Are weekends worth less?", (s) => {
        const r = pick(s);
        return { headline: `A weekend day earned ${change(r.weekend, r.weekday)} than a weekday`, detail: `This compares average days of ${s.year} for a ${place(s)}.`,
          unit: DAY, digits: 3, bars: [{ name: "Weekday", value: r.weekday, on: r.weekday >= r.weekend }, { name: "Weekend day", value: r.weekend, on: r.weekend > r.weekday }] };
      }],
      per_mwh: ["How much does each MWh sold bring in?", (s) => {
        const value = (r) => r.revenue * monthsIn(r) / r.sold_kwh_per_kw * 1000, all = byYear(s);
        return { headline: `${usd(value(pick(s)), 0)} for each MWh sold in ${s.year}`, detail: "This is after paying for the energy used to charge, including losses.",
          unit: `${MWH} sold`, digits: 0, bars: all.map((r) => ({ name: r.year, value: value(r), on: r.year === s.year })) };
      }],
    },
    Location: {
      hub: ["Which hub pays the most?", (s) => {
        const all = byHub(s).sort((a, b) => b.revenue - a.revenue);
        return { headline: `${HUBS[all[0].hub]} paid the most in ${s.year}`, detail: `A ${s.hours}-hour battery there earned ${change(all[0].revenue, all.at(-1).revenue)} than at ${HUBS[all.at(-1).hub]}, the lowest hub.`,
          bars: all.map((r) => ({ name: HUBS[r.hub], value: r.revenue, on: r.hub === s.hub })), note: "Your selected hub is highlighted." };
      }],
      hub_all_years: ["Which hub is best over all years?", (s) => {
        const all = hubs.map((hub) => ({ hub, value: mean(byYear({ ...s, hub }).map((r) => r.revenue)) })).sort((a, b) => b.value - a.value);
        const wins = years.filter((year) => most(byHub({ ...s, year }), (r) => r.revenue).hub === all[0].hub).length;
        return { headline: `${HUBS[all[0].hub]} has the highest average since ${first}`, detail: `It was the best hub in ${wins} of ${years.length} years for a ${s.hours}-hour battery.`,
          bars: all.map((x) => ({ name: HUBS[x.hub], value: x.value, on: x.hub === s.hub })), note: "Your selected hub is highlighted." };
      }],
      hub_rank: ["How does my hub compare with the average?", (s) => {
        const all = byHub(s), avg = mean(all.map((r) => r.revenue)), mine = pick(s);
        const rank = all.filter((r) => r.revenue > mine.revenue).length + 1;
        return { headline: `${HUBS[s.hub]} earned ${change(mine.revenue, avg)} than the average hub`, detail: `It ranks ${rank} of ${hubs.length} in ${s.year}.`,
          bars: [{ name: HUBS[s.hub], value: mine.revenue, on: true }, { name: "Average of 5 hubs", value: avg }] };
      }],
      hub_gap: ["Does location matter more now than before?", (s) => {
        const gap = (year) => { const v = byHub({ ...s, year }).map((r) => r.revenue); return Math.max(...v) / Math.min(...v) - 1; };
        return { headline: `The best hub beat the worst by ${pct(gap(last))} in ${last}`, detail: `In ${first} the gap was ${pct(gap(first))}.`,
          unit: "Best hub over worst hub, %", percent: true, bars: yearBars(s, gap) };
      }],
      hub_fall: ["Which hub has held up best?", (s) => {
        const all = hubs.map((hub) => ({ hub, value: pick({ ...s, hub, year: last }).revenue / pick({ ...s, hub, year: first }).revenue })).sort((a, b) => b.value - a.value);
        return { headline: `${HUBS[all[0].hub]} kept ${pct(all[0].value)} of its ${first} revenue`, detail: `${HUBS[all.at(-1).hub]} kept the least, ${pct(all.at(-1).value)}.`,
          unit: `${last} revenue as a share of ${first}`, percent: true, bars: all.map((x) => ({ name: HUBS[x.hub], value: x.value, on: x.hub === s.hub })), note: "Your selected hub is highlighted." };
      }],
      hub_negative: ["Where are prices most often negative?", (s) => {
        const all = hubs.map((hub) => market({ ...s, hub })).sort((a, b) => b.negative_share - a.negative_share);
        return { headline: `${HUBS[all[0].hub]}: ${pct(all[0].negative_share)} of the time in ${s.year}`, detail: "When the price is below zero, a battery is paid to charge.",
          unit: "Share of 15-minute intervals below zero", percent: true, bars: all.map((m) => ({ name: HUBS[m.hub], value: m.negative_share, on: m.hub === s.hub })), note: "Your selected hub is highlighted." };
      }],
    },
    Battery: {
      hours: ["Is a 1, 2 or 4-hour battery better?", (s) => {
        const all = byHours(s), [, b, d] = all;
        return { headline: `4 hours earned ${change(d.revenue, b.revenue)} than 2 hours`, detail: `It also needs twice the storage. Per kWh of storage, 4 hours earned ${usd(d.revenue / 4)} a month and 2 hours earned ${usd(b.revenue / 2)}.`,
          bars: all.map((r) => ({ name: hourName(r.hours), value: r.revenue, on: r.hours === s.hours })), note: "The better choice depends on what the extra storage costs." };
      }],
      per_kwh: ["Which length earns most per kWh of storage?", (s) => {
        const all = byHours(s), top = most(all, (r) => r.revenue / r.hours);
        return { headline: `The ${top.hours}-hour battery, at ${usd(top.revenue / top.hours)} per kWh each month`, detail: "Storage is a large part of the price, so this shows how hard each kWh works.",
          unit: "$ per kWh of storage, per month", bars: all.map((r) => ({ name: hourName(r.hours), value: r.revenue / r.hours, on: r === top })) };
      }],
      extra_hours: ["What does each extra hour add?", (s) => {
        const [a, b, d] = byHours(s).map((r) => r.revenue);
        return { headline: `The second hour adds ${usd(b - a)}, hours 3 and 4 add ${usd((d - b) / 2)} each`, detail: `Figures are per kW per month at ${HUBS[s.hub]} in ${s.year}. An extra hour is worth buying only if it costs less than it adds.`,
          bars: [{ name: "First hour", value: a }, { name: "Second hour", value: b - a, on: true }, { name: "Third and fourth, each", value: (d - b) / 2 }] };
      }],
      cycles: ["How hard does the battery work?", (s) => {
        const all = byHours(s);
        return { headline: `${pick(s).cycles.toFixed(2)} full cycles a day in ${s.year}`, detail: "One cycle is a full charge and discharge. Warranties often limit how many are allowed.",
          unit: "Full cycles per day", plain: true, bars: all.map((r) => ({ name: hourName(r.hours), value: r.cycles, on: r.hours === s.hours })) };
      }],
      efficiency: ["How much does efficiency matter?", (s) => {
        const t = two(s), rows = [[0.8, "80%"], [undefined, "85%"], [0.9, "90%"]].map(([efficiency, name]) => ({ name, value: pick({ ...t, efficiency }).revenue, on: !efficiency }));
        return { headline: `Going from 85% to 90% earned ${change(rows[2].value, rows[1].value)}`, detail: "Round-trip efficiency is the share of the energy put in that comes back out.",
          bars: rows, note: "For a 2-hour battery. The rest of this page uses 85%." };
      }],
      wear: ["What if battery wear costs more or less?", (s) => {
        const t = two(s), rows = [[0, "$0 per MWh"], [undefined, "$10 per MWh"], [20, "$20 per MWh"]].map(([wear_cost, name]) => ({ name, value: pick({ ...t, wear_cost }).cycles, on: wear_cost === undefined }));
        return { headline: `It would run ${rows[0].value.toFixed(2)} to ${rows[2].value.toFixed(2)} cycles a day`, detail: "The higher the cost of wear, the more small price gaps the battery skips.",
          unit: "Full cycles per day, by wear cost", plain: true, bars: rows, note: "For a 2-hour battery. The rest of this page uses $10." };
      }],
      fade: ["What happens as the battery ages?", (s) => {
        const all = [2, 1.8, 1.6, 1.4, 1.2].map((hours) => pick({ ...s, hours }));
        return { headline: `At 80% capacity it earns ${change(all[2].revenue, all[0].revenue)}`, detail: "In my field study, two years of data from a real grid battery showed 4.0 to 4.9% capacity loss a year. At that pace it reaches 80% after four to five years.",
          bars: all.map((r) => ({ name: `${Math.round(r.hours * 50)}% left`, value: r.revenue, on: r.hours === 2 })), note: `For a battery that starts with 2 hours, on ${s.year} prices.` };
      }],
      size: ["What would my battery size earn in a year?", (s, v) => {
        const r = pick(s), yearly = r.revenue * 12 * v.size * 1000;
        return { inputs: ["size"], headline: `About ${usd(yearly / 1e6, 2)} million a year for ${v.size} MW`, detail: `That is ${v.size * s.hours} MWh of storage at ${HUBS[s.hub]}, if a whole year looked like ${s.year}.`,
          unit: "$ million per year", bars: byYear(s).map((x) => ({ name: x.year, value: x.revenue * 12 * v.size / 1000, on: x.year === s.year })), note: "Assumes the battery is too small to change the market price." };
      }],
    },
    Strategy: {
      max: ["How close is that to the maximum?", (s) => {
        const all = Object.keys(STRATEGY).map((strategy) => pick({ ...s, strategy }));
        return { headline: `It captures ${pct(share(pick(s)))} of the perfect result`, detail: "Perfect foresight knows every price in advance, so nobody can reach it. The other three use only information available at the time.",
          bars: all.map((r) => ({ name: STRATEGY[r.strategy], value: r.revenue, on: r.strategy === "spike_aware" })), note: "The highlighted strategy follows day-ahead prices and breaks away when real-time prices move more than $200/MWh from them." };
      }],
      spikes: ["Is it worth reacting to price spikes?", (s) => {
        const a = pick(s), b = pick({ ...s, strategy: "follow_day_ahead" });
        return { headline: Math.abs(a.revenue / b.revenue - 1) < 0.015 ? `It made almost no difference in ${s.year}` : `Reacting earned ${change(a.revenue, b.revenue)} in ${s.year}`, detail: "Both strategies follow the published day-ahead prices. Only one also reacts when the real-time price jumps.",
          bars: [{ name: "Plan + price spikes", value: a.revenue, on: a.revenue >= b.revenue }, { name: "Fixed daily plan", value: b.revenue, on: b.revenue > a.revenue }] };
      }],
      day_or_real: ["Sell a day ahead or in real time?", (s) => {
        const a = pick({ ...s, strategy: "day_ahead" }), b = pick({ ...s, strategy: "follow_day_ahead" });
        return { headline: `${b.revenue >= a.revenue ? "Real time" : "Day ahead"} earned more in ${s.year}`, detail: "Selling a day ahead fixes the price but must be planned earlier. Selling in real time takes whatever price comes.",
          bars: [{ name: "Sold a day ahead", value: a.revenue, on: a.revenue > b.revenue }, { name: "Sold in real time", value: b.revenue, on: b.revenue >= a.revenue }] };
      }],
      capture_trend: ["Is it getting harder to earn the maximum?", (s) => {
        const all = byYear(s).map((r) => ({ name: r.year, value: share(r), on: r.year === s.year }));
        return { headline: `${pct(all.at(-1).value)} of the maximum in ${last}, ${pct(all[0].value)} in ${first}`, detail: "This is the share of the perfect-foresight revenue that a realistic strategy reaches.",
          unit: "Share of the maximum", percent: true, bars: all };
      }],
      capture_hub: ["Where is it easiest to get close to the maximum?", (s) => {
        const all = byHub(s).map((r) => ({ hub: r.hub, value: share(r) })).sort((a, b) => b.value - a.value);
        return { headline: `${HUBS[all[0].hub]}, at ${pct(all[0].value)} of the maximum`, detail: "A high share usually means prices followed the day-ahead pattern closely.",
          unit: "Share of the maximum", percent: true, bars: all.map((x) => ({ name: HUBS[x.hub], value: x.value, on: x.hub === s.hub })), note: "Your selected hub is highlighted." };
      }],
      capture_hours: ["Are longer batteries easier to run well?", (s) => {
        const all = byHours(s).map((r) => ({ name: hourName(r.hours), value: share(r), on: r.hours === s.hours }));
        return { headline: `4 hours reaches ${pct(all[2].value)} of its maximum, 1 hour reaches ${pct(all[0].value)}`, detail: "A short battery has to hit the single best moment. A longer one spreads its sales over more hours.",
          unit: "Share of the maximum", percent: true, bars: all };
      }],
      foresight: ["What would a perfect forecast be worth?", (s) => {
        const a = pick(s), b = pick({ ...s, strategy: "ceiling" });
        return { headline: `${usd(b.revenue - a.revenue)} per kW each month`, detail: "That is the gap between this strategy and one that knows every price. Better forecasting can close part of it, never all.",
          bars: [{ name: "Earned", value: a.revenue, on: true }, { name: "Missed", value: b.revenue - a.revenue }] };
      }],
    },
    Risk: {
      days: ["Does it depend on a few big days?", (s) => {
        const r = pick(s);
        return { headline: `The best 5% of days made ${pct(r.best_days_share)} of the revenue`, detail: "A battery that was out of service on those days would have missed that share.",
          unit: "Share of the year's revenue", percent: true, bars: [{ name: "Best 5% of days", value: r.best_days_share, on: true }, { name: "All other days", value: 1 - r.best_days_share }] };
      }],
      top_days: ["Which days were the best?", (s) => {
        const list = Object.entries(pick(s).top_days);
        return { headline: `${longDate(list[0][0])} was the best day`, detail: `It earned ${usd(list[0][1])} per kW, as much as ${Math.round(list[0][1] / pick(s).mean_day)} average days.`,
          unit: DAY, bars: list.map(([d, v], i) => ({ name: dayMonth(d), value: v, on: i === 0 })) };
      }],
      miss_ten: ["What if it missed the 10 best days?", (s) => {
        const r = pick(s);
        return { headline: `Revenue would fall by ${pct(r.best_10_share)}`, detail: `Ten days are only ${pct(10 / r.days)} of the days counted in ${s.year}. Being available at the right time matters.`,
          bars: [{ name: "All days", value: r.revenue }, { name: "Without the 10 best", value: r.revenue * (1 - r.best_10_share), on: true }] };
      }],
      loss_days: ["How often does it lose money?", (s) => {
        const r = pick(s);
        return { headline: `On ${r.loss_days} of ${r.days} days in ${s.year}`, detail: "This happens when it buys energy at a price that later turns out too high, or charges for the next day.",
          unit: "Days with a loss", plain: true, digits: 0, bars: yearBars(s, (year) => pick({ ...s, year }).loss_days) };
      }],
      worst_day: ["What was the worst day?", (s) => {
        const [d, v] = pick(s).worst_day, r = pick(s);
        return { headline: `${longDate(d)}: ${v < 0 ? "a loss of " + usd(-v, 3) : usd(v, 3)} per kW`, detail: `An average day earned ${usd(r.mean_day, 3)} per kW.`,
          unit: DAY + ", size only", digits: 3, bars: [{ name: v < 0 ? "Worst day (loss)" : "Worst day", value: Math.abs(v), on: true }, { name: "Average day (gain)", value: r.mean_day }] };
      }],
      typical_day: ["What does a typical day look like?", (s) => {
        const r = pick(s);
        return { headline: `Half of all days earned less than ${usd(r.median_day, 3)} per kW`, detail: `The average is higher, ${usd(r.mean_day, 3)}, because a few very good days pull it up.`,
          unit: DAY, digits: 3, bars: [{ name: "Middle day", value: r.median_day, on: true }, { name: "Average day", value: r.mean_day }] };
      }],
    },
    Prices: {
      average: ["What was the average power price?", (s) => ({ headline: `${usd(market(s).rt_mean)} per MWh in ${s.year}`, detail: `This is the real-time price at the ${HUBS[s.hub]} hub. A battery earns from price differences, not from the average.`,
        unit: MWH, bars: yearBars(s, (year) => market({ ...s, year }).rt_mean), note: partial(s) })],
      highest: ["What was the highest price?", (s) => {
        const m = market(s);
        return { headline: `${usd(m.rt_max, 0)} per MWh on ${longDate(m.rt_max_date)}`, detail: `It came in the hour starting ${clock(m.rt_max_hour)}, Texas time. That is ${Math.round(m.rt_max / m.rt_mean)} times the average price of the year.`,
          unit: `Highest 15-minute price, ${MWH}`, digits: 0, bars: yearBars(s, (year) => market({ ...s, year }).rt_max) };
      }],
      above_100: ["How often is power above $100?", (s) => ({ headline: `${Math.round(market(s).hours_above_100)} hours in ${s.year}`, detail: `That is ${(market(s).hours_above_100 / pick(s).days / 24 * 100).toFixed(1)}% of the time at ${HUBS[s.hub]}. A battery wants to be full before they come.`,
        unit: "Hours above $100 per MWh", plain: true, digits: 0, bars: yearBars(s, (year) => market({ ...s, year }).hours_above_100), note: partial(s) })],
      negative: ["How often is the price below zero?", (s) => ({ headline: `${pct(market(s).negative_share)} of the time in ${s.year}`, detail: `At ${HUBS[s.hub]}, power sometimes has a negative price because there is more wind and solar than the grid can use or move.`,
        unit: "Share of 15-minute intervals", percent: true, bars: yearBars(s, (year) => market({ ...s, year }).negative_share) })],
      spread: ["How big is the daily price gap?", (s) => ({ headline: `${usd(market(s).daily_spread, 0)} per MWh on an average day in ${s.year}`, detail: "This is the gap between the two most expensive and the two cheapest hours of the day. It is what a 2-hour battery lives on.",
        unit: MWH, digits: 0, bars: yearBars(s, (year) => market({ ...s, year }).daily_spread) })],
      by_hour: ["When is power most expensive?", (s) => {
        const v = market(s).rt_by_hour, top = v.indexOf(Math.max(...v)), low = v.indexOf(Math.min(...v));
        return { headline: `The hour starting ${clock(top + 1)}, at ${usd(v[top], 0)} per MWh`, detail: `The cheapest is the hour starting ${clock(low + 1)}, at ${usd(v[low], 0)}. Times are Texas time.`,
          unit: `Average real-time price, ${MWH}`, digits: 0, bars: hourBars(v, (x, i) => i === top || i === low) };
      }],
      by_month: ["Which month had the highest prices?", (s) => {
        const v = market(s).rt_by_month, top = v.indexOf(Math.max(...v));
        return { headline: `${LONG[top]}, at ${usd(v[top], 0)} per MWh`, detail: `This is the average real-time price at ${HUBS[s.hub]} in ${s.year}. An expensive month is not always a good month for a battery.`,
          unit: MWH, digits: 0, bars: v.map((x, i) => ({ name: MONTHS[i], value: x, on: i === top })), note: s.year === last ? late : "" };
      }],
    },
    Operation: {
      charge: ["When does it charge?", (s) => {
        const v = pick(s).charge_by_hour, top = v.indexOf(Math.max(...v)), mid = sum(v.slice(9, 16));
        return { headline: `Most often in the hour starting ${clock(top + 1)}`, detail: `${pct(mid)} of its charging happens between 9:00 and 16:00, when solar output is high.`,
          unit: "Share of all energy bought", percent: true, bars: hourBars(v, (x, i) => i === top) };
      }],
      sell: ["When does it sell?", (s) => {
        const v = pick(s).sell_by_hour, top = v.indexOf(Math.max(...v)), evening = sum(v.slice(17, 22));
        return { headline: `Most often in the hour starting ${clock(top + 1)}`, detail: `${pct(evening)} of its sales happen between 17:00 and 22:00, as the sun sets and people get home.`,
          unit: "Share of all energy sold", percent: true, bars: hourBars(v, (x, i) => i === top) };
      }],
      plan: ["What should it do on the next day?", (s) => {
        const p = nextDay(s), day = deliveryDay(p);
        if (!p.schedule.length) return { headline: `Stay idle on ${day}`, detail: "The price gap does not cover losses and wear.", bars: [] };
        const span = (action) => p.schedule.filter((x) => x.action === action).map((x) => clock(x.hour_ending)).join(", ");
        return { headline: `Expected revenue: ${usd(p.expected_revenue_usd, 0)} on ${day}`, detail: `Charge in the hours starting ${span("charge")}. Discharge in the hours starting ${span("discharge")}.`,
          unit: `Day-ahead price in each active hour, ${MWH}`, bars: p.schedule.map((x) => ({ name: `${clock(x.hour_ending)} ${x.action}`, value: x.price, on: x.action === "discharge" })),
          note: "For a 100 MW, 2-hour battery that starts empty, on ERCOT's published day-ahead prices. Texas time. A plan to review, not an order." };
      }],
      plan_hubs: ["Which hub looks best for the next day?", (s) => {
        const all = [...plan].sort((a, b) => b.expected_revenue_usd - a.expected_revenue_usd);
        return { headline: `${HUBS[all[0].hub]}, with ${usd(all[0].expected_revenue_usd, 0)} expected`, detail: `For a 100 MW, 2-hour battery on ${deliveryDay(all[0])}, before wear.`,
          unit: "Expected $ for the day", digits: 0, bars: all.map((p) => ({ name: HUBS[p.hub], value: p.expected_revenue_usd, on: p.hub === s.hub })), note: "Your selected hub is highlighted." };
      }],
    },
    "Money and services": {
      payback: ["How long until it pays for itself?", (s, v) => {
        const r = pick(s), yearly = r.revenue * 12 - v.upkeep, price = v.cost * s.hours, n = price / yearly;
        return { inputs: ["cost", "upkeep"], headline: yearly <= 0 ? "At these costs it never pays back" : `About ${n < 100 ? n.toFixed(0) : "100+"} years on energy revenue alone`,
          detail: yearly <= 0 ? "Yearly upkeep is higher than yearly revenue." : `You would pay ${usd(price, 0)} per kW and keep ${usd(yearly, 0)} per kW each year, if every year looked like ${s.year}.`,
          unit: "$ per kW", digits: 0, bars: [{ name: "Purchase price", value: price }, { name: "Kept per year", value: Math.max(yearly, 0), on: true }],
          note: "The costs are examples. Type your own. Tax credits, financing, ancillary services and ageing are left out." };
      }],
      target_cost: ["What price would pay back in 10 years?", (s, v) => {
        const at = (r) => Math.max(0, (r.revenue * 12 - v.upkeep) * 10 / r.hours), all = byHours(s);
        return { inputs: ["upkeep"], headline: `${usd(at(pick(s)), 0)} per kWh installed, or less`, detail: `That is for a ${place(s)}, if ten years looked like ${s.year}.`,
          unit: "Highest price for a 10-year payback, $ per kWh", digits: 0, bars: all.map((r) => ({ name: hourName(r.hours), value: at(r), on: r.hours === s.hours })), note: "The upkeep is an example. Tax credits, financing, ancillary services and ageing are left out." };
      }],
      toll: ["Is a fixed contract better than the market?", (s, v) => {
        const r = pick(s), better = r.revenue > v.toll;
        return { inputs: ["toll"], headline: better ? `The market paid ${change(r.revenue, v.toll || 0.01)} in ${s.year}` : `The contract paid ${change(v.toll, r.revenue)} in ${s.year}`,
          detail: "With a fixed contract, a buyer pays the owner the same amount every month and takes the market risk.",
          bars: [{ name: "Fixed contract", value: v.toll, on: !better }, { name: "Market", value: r.revenue, on: better }], note: "The contract price is an example. Type a real offer." };
      }],
      services: ["What do ancillary services pay?", (s) => {
        const rows = Object.entries(service(s.year).per_kw_month).sort((x, y) => y[1] - x[1]);
        return { headline: `${SERVICE[rows[0][0]]} paid the most in ${s.year}`, detail: "The grid operator pays batteries to stand ready. This is what 1 kW would get if it were sold day-ahead in every hour of the year.",
          bars: rows.map(([k, x], i) => ({ name: SERVICE[k], value: x, on: i === 0 })), note: "Do not add this to energy revenue: the same capacity cannot always do both. Each service also needs energy held in reserve, which limits short batteries." };
      }],
    },
  };
  return groups;
}
