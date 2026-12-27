import { jobTitle, meaning, objectives, planNames, range, time, work, type T } from './common.ts'
import type { Plan, PlanKey, Solution, Study } from './core/types.ts'

// Values enter text nodes only. Job names can come from an imported study.
function escapeText(text: string) {
  return text
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

const hour = (h: number) => String(h).padStart(2, '0')
const sci = (x: number) => x.toExponential(2).replace('e+', 'e')

// Keep small nonzero tariffs visible. Wide figures get a shorter form in the ledger only.
function number(x: number, digits = 2) {
  return x !== 0 && Math.abs(x) < 10 ** -digits
    ? String(+x.toPrecision(4))
    : String(+x.toFixed(digits))
}

function compact(x: number, digits = 2) {
  // Ignore floating-point cancellation in AC flows, keeping tariff precision separate.
  if (digits === 2 && Math.abs(x) < 1e-12) return '0'
  const text = number(x, digits)
  if (text.length <= 7) return text
  const shorter = String(+x.toPrecision(5))
  return shorter.length <= 7 ? shorter : sci(x)
}

function amount(x: number) {
  if (Math.abs(x) < 1e-12) return '0.00'
  return x !== 0 && Math.abs(x) < 0.01
    ? compact(x, 4)
    : x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function delta(x: number) {
  return Math.abs(x) < 1e-10 ? '0.00' : (x > 0 ? '+' : '−') + amount(Math.abs(x))
}

function chart(plan: Plan, t: T) {
  const { rows } = plan.simulation
  const max = Math.max(...rows.flatMap((r) => [r.load, r.pv, r.grid]))
  const step = 10 ** Math.floor(Math.log10(max || 1))
  const top = (Math.ceil((max / step) * 2) * step) / 2 || 1
  const x = (h: number) => 50 + h * 27
  const y = (value: number) => +(108 - (value / top) * 98).toFixed(2)
  const lines = [0, top / 2, top]
    .map(
      (v) =>
        `<path d="M50 ${y(v)}H698" stroke="#d8dfe8"/><text x="43" y="${y(v) + 4}" text-anchor="end">${compact(v)}</text>`,
    )
    .join('')
  const ticks = [0, 3, 6, 9, 12, 15, 18, 21, 24]
    .map(
      (h) =>
        `<text x="${x(h)}" y="126" class="${h % 6 ? 'minor' : 'major'}" text-anchor="${h === 0 ? 'start' : h === 24 ? 'end' : 'middle'}">${time(h)}</text>`,
    )
    .join('')
  const bars = rows
    .map(
      (r) =>
        `<rect x="${x(r.hour) + 3}" y="${y(r.grid)}" width="21" height="${(108 - y(r.grid)).toFixed(2)}" fill="#b3abfa"/>`,
    )
    .join('')
  // Each hourly average is constant on [h, h+1). Steps avoid implying an interpolated ramp.
  const line = (field: 'load' | 'pv') =>
    rows.map((r, i) => `${i ? 'V' : 'M50 '}${y(r[field])}H${x(i + 1)}`).join('')
  const labels = [t('购电', 'Grid imports'), t('总负荷', 'Total load'), t('光伏', 'PV')]
  const peak = rows.reduce((a, b) => (b.grid > a.grid ? b : a))
  const note =
    plan.peak < 1e-12
      ? t('该方案全天无需购电。', 'No imports are needed during the day.')
      : t(
          `购电峰值首次出现在 ${range(peak.hour, 1)}。该时段购电 ${amount(peak.grid)} kWh，电费 ${amount(peak.grid * peak.price)} 元。`,
          `Imports first peak at ${range(peak.hour, 1)}. The grid supplies ${amount(peak.grid)} kWh at a cost of ¥${amount(peak.grid * peak.price)}.`,
        )
  return `<figure>
    <figcaption><h2>${t('全天功率', 'Power profile')} <small>kW</small></h2>
      <span class="legend"><span>${labels[0]}</span><span>${labels[1]}</span><span>${labels[2]}</span></span>
    </figcaption>
    <svg class="profile" viewBox="0 0 704 132" role="img" aria-label="${labels.join(', ')} · 00:00–24:00 · kW">
      <g fill="#526179" font-size="11">${lines}${ticks}</g>
      ${bars}
      <path d="${line('load')}" fill="none" stroke="#1c2a45" stroke-width="2"/>
      <path d="${line('pv')}" fill="none" stroke="#087f6c" stroke-width="2.4" stroke-dasharray="6 3"/>
    </svg><p class="spec">${note}</p>
  </figure>`
}

function jobTable(study: Study, solution: Solution, plan: Plan, t: T) {
  const { battery: b } = study.scenario
  const slots = t(
    `并行上限 ${study.parallel} · 可行排程 ${solution.feasible} / ${solution.combinations}`,
    `Up to ${study.parallel} concurrent · ${solution.feasible} / ${solution.combinations} feasible`,
  )
  const headers = [
    t('任务', 'Job'),
    t('可用时窗', 'Window'),
    t('实际排程', 'Scheduled'),
    t('时长', 'Duration'),
    t('功率', 'Power'),
    t('任务电量', 'Energy'),
  ]
  const rows = study.jobs
    .map(
      (j, i) => `<tr>
    <th scope="row"><bdi>${escapeText(jobTitle(j, t))}</bdi></th>
    <td>${time(j.earliest)}–${time(j.deadline)}</td>
    <td>${j.fixed != null ? `<strong>${t('固定', 'Fixed')}</strong> ` : ''}${range(plan.starts[i], j.duration)}</td>
    <td>${j.duration} h</td><td>${compact(j.power)} kW</td><td>${compact(j.power * j.duration)} kWh</td>
  </tr>`,
    )
    .join('')
  const state =
    plan.simulation.strategy === 'baseline' || !b.capacity || !b.power || b.minSoc === b.maxSoc
      ? t('未启用', 'off')
      : t('已启用', 'on')
  const spec = [
    `${t('储能', 'Storage')} (${state})  ${number(b.capacity)} kWh / ${number(b.power)} kW`,
    `SOC ${number(100 * b.minSoc)}–${number(100 * b.maxSoc)}%`,
    `${t('往返效率', 'Round trip')} ${number(100 * b.efficiency, 3)}%`,
    `${t('放电折旧', 'Discharge wear')} ¥${number(b.wear, 5)}/kWh`,
  ]
  return `<section><div class="section-head"><h2>${t('任务排程', 'Job schedule')}</h2><small>${slots}</small></div>
    <div class="wide"><table class="jobs" aria-label="${t('任务排程', 'Job schedule')}"><thead><tr>${headers.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows}</tbody></table></div><p class="spec">${spec.join('  ·  ')}</p></section>`
}

function comparison(study: Study, solution: Solution, key: PlanKey, t: T) {
  const names = planNames(t)
  const mixed = study.objective === 'blended'
  const heads = [
    t('方案', 'Plan'),
    t('开工整点', 'Starts (h)'),
    t('购电 kWh', 'Grid kWh'),
    t('成本 ¥', 'Cost ¥'),
    t('排放 kg CO₂e', 'kg CO₂e'),
    t('峰值 kW', 'Peak kW'),
  ]
  if (mixed) heads.push(t('综合值 ¥', 'Score ¥'))
  const rows = (Object.keys(names) as PlanKey[])
    .map((k) => {
      const p = solution.plans[k]
      const cells = [
        p.starts.map(hour).join(' · '),
        amount(p.simulation.summary.grid),
        amount(p.cost),
        amount(p.emissions),
        amount(p.peak),
      ]
      if (mixed) cells.push(amount(p.score))
      return `<tr data-plan="${k}"${k === key ? ' class="chosen"' : ''}><th scope="row">${names[k]}</th>${cells.map((v) => `<td>${v}</td>`).join('')}</tr>`
    })
    .join('')
  const price = number(study.carbonPrice, 4)
  const note = mixed
    ? t(
        `综合值 = 成本 + 排放量 (kg CO₂e) × ${price} 元/t CO₂e ÷ 1000。`,
        `Score = cost + kg CO₂e × ¥${price}/t CO₂e ÷ 1000.`,
      )
    : t(
        `碳价 ${price} 元/t CO₂e 仅用于综合目标。`,
        `The carbon price of ¥${price}/t CO₂e applies only to the blended score.`,
      )
  return `<section><div class="section-head"><h2>${t('四组方案对照', 'Plan comparison')}</h2>
     <small>${t('开工时刻按上表任务顺序排列', 'Starts follow the job order above')}</small></div>
     <div class="wide"><table class="comparison" aria-label="${t('四组方案对照', 'Plan comparison')}"><thead><tr>${heads.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead>
     <tbody>${rows}</tbody></table></div><p class="spec">${note} ${t('三个目标均未约束购电峰值。', 'None of the objectives caps peak imports.')}</p></section>`
}

function overview(study: Study, solution: Solution, key: PlanKey, t: T) {
  const plan = solution.plans[key]
  const baseline = solution.plans.immediate
  const ref = key === 'immediate' ? solution.plans.joint : baseline
  const relative =
    key === 'immediate' ? t('相对联合优化', 'vs joint optimum') : t('相对基准', 'vs baseline')
  const metrics = [
    [t('运行成本', 'Operating cost'), '¥', amount(plan.cost), delta(plan.cost - ref.cost)],
    [
      t('购电排放', 'Grid emissions'),
      'kg CO₂e',
      amount(plan.emissions),
      delta(plan.emissions - ref.emissions),
    ],
    [t('购电峰值', 'Peak import'), 'kW', amount(plan.peak), delta(plan.peak - ref.peak)],
    [t('任务电量', 'Job energy'), 'kWh', amount(work(study)), t('四组相同', 'Same for all plans')],
  ]
  return `<div class="title"><h1>${planNames(t)[key]}</h1><span>${t('优化目标', 'Objective')} · ${objectives(t)[study.objective]}</span></div>
     <p class="lead">${meaning(t)[key]}</p>
     <div class="metrics">${metrics
       .map(
         ([label, unit, value, diff], i) => `<div>
       <span>${label} <small>${unit}</small></span>
       <b class="${value.length > 12 ? 'narrow' : value.length > 9 ? 'mid' : ''}">${value}</b>
       <small>${i === 3 ? diff : `${diff} ${relative}`}</small></div>`,
       )
       .join('')}</div>
     ${jobTable(study, solution, plan, t)}
     ${chart(plan, t)}
     ${comparison(study, solution, key, t)}
     <aside><h2>${t('课堂讨论', 'Discussion')}</h2>
       <p>${t(
         '运行成本包括购电费和放电折旧，购电排放按逐时电网因子计算。若购电峰值不能高于基准，四个方案中哪个排放最低？请从第二页选两个时段解释取舍。',
         'Operating cost includes electricity and wear. Emissions use hourly grid factors. Which plan emits least without exceeding the baseline peak? Use two hours from page 2 to explain the trade-off.',
       )}</p></aside>
       <div class="notes" aria-hidden="true"><i></i>${study.jobs.length < 4 ? '<i></i><i></i>' : ''}</div>`
}

function ledger(study: Study, plan: Plan, t: T) {
  const { summary: s, rows } = plan.simulation
  const { hours, battery: b } = study.scenario
  const heads = [
    t('时段', 'Hour'),
    t('基础', 'Base'),
    t('任务', 'Jobs'),
    t('光伏', 'PV'),
    t('电价', 'Rate'),
    t('因子', 'Factor'),
    t('充电', 'Charge'),
    t('放电', 'Disch.'),
    t('购电', 'Grid'),
    t('弃光', 'Spill'),
    'SOC',
    t('成本', 'Cost'),
    t('排放', 'CO₂e'),
  ]
  const units = [
    'h',
    'kWh',
    'kWh',
    'kWh',
    '¥/kWh',
    'kg/kWh',
    'kWh',
    'kWh',
    'kWh',
    'kWh',
    '%',
    '¥',
    'kg',
  ]
  const soc = (fraction: number) => (b.capacity > 0 ? number(100 * fraction, 1) : '—')
  function cells(values: (number | string)[]) {
    return values.map((v) => `<td>${typeof v === 'number' ? compact(v) : v}</td>`).join('')
  }
  const body = rows
    .map((r, i) => {
      const factor = study.intensity[i]
      return `<tr data-hour="${hour(i)}"><th scope="row">${hour(i)}</th>${cells([
        hours[i].load,
        plan.jobLoad[i],
        r.pv,
        compact(r.price, 6),
        compact(factor, 6),
        r.charge,
        r.discharge,
        r.grid,
        r.curtailed,
        soc(r.soc),
        r.cost,
        r.grid * factor,
      ])}</tr>`
    })
    .join('')
  const total = cells([
    hours.reduce((sum, h) => sum + h.load, 0),
    work(study),
    s.pv,
    '—',
    '—',
    s.charge,
    s.discharge,
    s.grid,
    s.curtailed,
    soc(rows[23].soc),
    s.cost,
    plan.emissions,
  ])
  return `<div class="wide"><table class="ledger" aria-label="${t('逐时账本', 'Hourly ledger')}">
      <thead><tr>${heads.map((h, i) => `<th scope="col">${h}<small>${units[i]}</small></th>`).join('')}</tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr><th scope="row">${t('合计', 'Day')}</th>${total}</tr></tfoot>
    </table></div>`
}

function audit(study: Study, plan: Plan, t: T) {
  const { summary: s, rows } = plan.simulation
  const b = study.scenario.battery
  const terms = [
    [t('购电', 'Grid'), amount(s.grid)],
    [t('光伏', 'PV'), amount(s.pv)],
    [t('总负荷', 'Total load'), amount(s.load)],
    [t('弃光', 'Spill'), amount(s.curtailed)],
    [t('转换损耗', 'Loss'), amount(s.loss)],
  ]
  const start = amount(b.minSoc * b.capacity)
  const end = amount(rows[23].energy)
  const expenses = `¥${amount(s.bill)} + ¥${amount(s.degradation)} ≈ ¥${amount(s.cost)}`
  return `<section class="audit">
      <div class="section-head"><h2>${t('全天能量守恒', 'Daily energy balance')} <small>kWh</small></h2>
      <small>${t('电池电量 · 日初 → 日末', 'Stored energy · start → end')}  ${start} → ${end} kWh</small></div>
      <div class="balance">${terms.map(([label, value], i) => `${i ? `<b>${i === 2 ? '≈' : '+'}</b>` : ''}<div>${label}<strong>${value}</strong></div>`).join('')}</div>
      <p><strong>${t('购电费 + 放电折旧', 'Grid bill + battery wear')}</strong>　${expenses}</p>
      <p>${t('排放为逐时购电量乘以对应电网因子再求和，单位为 kg CO₂e。各列独立舍入，合计使用未舍入值。', 'Emissions sum hourly imports × the corresponding grid factor in kg CO₂e/kWh. Totals use unrounded data.')}</p>
    </section>`
}

/** Standalone, script-free report built from an already solved study. */
export function reportHTML(
  study: Study,
  solution: Solution,
  key: PlanKey,
  en: boolean,
  version: string,
): string {
  const t: T = (zh, english) => (en ? english : zh)
  const plan = solution.plans[key]
  const title = study.importCaps
    ? t(
        '仅联合优化执行净购电上限，其他三组为未限额对照',
        'Import caps apply only to the joint plan. All comparisons are unconstrained.',
      )
    : t('储能与柔性负荷实验报告', 'Storage &amp; flexible loads lab report')
  const name = planNames(t)[key]
  const release = escapeText(Array.from(version).slice(0, 30).join(''))
  const head = `<header><strong><svg width="29" height="18" viewBox="0 0 29 18" aria-hidden="true"><path fill="none" stroke="#604ce4" stroke-width="2.8" stroke-linejoin="round" d="M0 9h5l4-7 5 14 5-14 4 7h6"/></svg>WattShift</strong><span>${title}</span></header>`
  const foot = (page: number) =>
    `<footer><span>WattShift · ${release}</span><span>${name}　/　${objectives(t)[study.objective]}</span><b>0${page}　/　02</b></footer>`
  return `<!doctype html>
<html lang="${en ? 'en' : 'zh-CN'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>WattShift · ${name} · ${title}</title>
<style>${css}</style></head>
<body><main>
  <article class="sheet">${head}${overview(study, solution, key, t)}${foot(1)}</article>
  <article class="sheet">${head}
    <div class="title"><h1>${t('逐时账本', 'Hourly ledger')}</h1><span>${name} · ${objectives(t)[study.objective]}</span></div>
    <p class="lead">${t(
      '每行从对应整点起算 1 小时。SOC 为时段末值，合计行列出日末 SOC。容量为零时用 — 表示。',
      'Each row covers one hour from the stated start. SOC is at interval end or day end, and “—” indicates zero capacity.',
    )}</p>
    ${ledger(study, plan, t)}
    ${audit(study, plan, t)}
    ${foot(2)}
  </article>
</main></body></html>`
}

const css = `
@page { size:A4 portrait; margin:11mm 12mm }
* { box-sizing:border-box }
body {
  color:#18253c; background:#edf0f6; margin:0;
  font:12px/1.45 Arial, "Microsoft YaHei", "PingFang SC", sans-serif;
  font-variant-numeric:tabular-nums;
}
.sheet {
  max-width:210mm; min-height:297mm; margin:24px auto; padding:11mm 12mm;
  background:white; display:flex; flex-direction:column;
  box-shadow:0 3px 25px #19274312;
}
h1,h2,p,figure { margin:0 }
header, footer, header strong, .title, .section-head, figcaption, .legend, .balance {
  display:flex; align-items:center; justify-content:space-between; gap:8px;
}
header { border-bottom:1px solid #d8deea; padding-bottom:10px; color:#526179; font-weight:600 }
header strong { color:#251c5e; font-size:17px; letter-spacing:-.35px }
footer {
  margin-top:auto; border-top:1px solid #c9d1df; padding-top:9px;
  font-size:11px; color:#536079; line-height:1.35;
}
footer b { color:#30256a; white-space:nowrap }
.title { margin:16px 0 4px; align-items:baseline }
.title span { color:#5642cf; font-weight:bold; font-size:13px }
h1 { font-size:27px; line-height:1.2; letter-spacing:-.4px }
h2 { font-size:15px; line-height:1.4 }
small { color:#516079; font-size:11px; font-weight:400 }
.lead { color:#4a5972; margin-bottom:14px }
.metrics {
  display:grid; grid-template-columns:repeat(4,1fr); padding:12px 0;
  border-top:2px solid #604ce4; border-bottom:1px solid #ced5e3; background:#f7f8fc;
}
.metrics > div { padding:0 11px; border-left:1px solid #d8deea; overflow-wrap:anywhere }
.metrics > div:first-child { border:0 }
.metrics span { font-weight:600 }
.metrics b { display:block; font-size:24px; letter-spacing:-.35px; line-height:1.35 }
.metrics b.mid { font-size:20px }
.metrics b.narrow { font-size:15px }
.metrics div:first-child b { color:#513cc7 }
.metrics div:nth-child(2) b { color:#067866 }
section,figure { margin-top:18px }
.section-head,figcaption { margin-bottom:7px; align-items:baseline }
table { width:100%; font-size:11.5px; text-align:right; border-collapse:collapse; line-height:1.35 }
th,td { border-bottom:1px solid #dde3ed; padding:5px 6px; white-space:nowrap }
th { font-weight:600 }
tr > :first-child { text-align:left }
thead { background:#f0f3f8; color:#3e4e69; font-size:11px }
.jobs { table-layout:fixed }
.jobs th:first-child { width:36%; white-space:normal; overflow-wrap:anywhere }
.jobs th:nth-child(2) { width:14% }
.jobs th:nth-child(3) { width:19% }
.jobs th:nth-child(4) { width:9% }
.jobs th:nth-child(5) { width:11% }
.jobs strong { font-size:10px; color:#965406 }
.spec { margin-top:6px; color:#455570; font-size:11px; white-space:pre-wrap }
.comparison .chosen { color:#4430b6; font-weight:bold; background:#f2f0ff }
.chosen th { box-shadow:inset 3px 0 #604ce4; padding-left:9px }
.legend { gap:16px; color:#42516b; font-size:11px }
.legend span:before { content:""; display:inline-block; width:16px; margin:0 5px 3px 0; border-top:2px solid #1c2a45 }
.legend span:first-child:before { border-top:8px solid #b3abfa; margin-bottom:0 }
.legend span:last-child:before { border-top:2px dashed #087f6c }
.profile { display:block; width:100% }
aside { margin:17px 0; border-left:3px solid #129680; padding:1px 12px }
aside h2 { color:#086b5d; font-size:13px; margin-bottom:3px }
.ledger { table-layout:fixed; font-size:11px }
.ledger th, .ledger td { padding:5px 2px }
.ledger thead { font-size:10.5px }
.ledger thead small { display:block; font-size:10px }
.ledger th:first-child { width:5%; padding-left:4px }
.ledger tr > :nth-child(11) { width:6.3% }
.ledger tr > :nth-child(9),.ledger tr > :nth-child(12) { color:#4935bb; font-weight:bold }
.ledger tr > :last-child { color:#056b59; padding-right:5px }
.ledger tr:nth-child(6n) > * { border-color:#a8b4c7 }
.ledger tfoot { font-weight:bold; background:#f0f3f8; border-top:1.5px solid #6b7891 }
.audit { margin:17px 0 }
.balance { padding:9px 12px; border-block:1px solid #d5dce8; background:#f8f9fd; color:#4b5870; font-size:11px }
.balance strong { display:block; font-size:14px; color:#1b2942 }
.balance b { font-size:16px; color:#604ce4 }
.audit p { margin-top:7px; font-size:11.5px }
.audit p:last-child { color:#455570; font-size:11px }
@media screen and (max-width:810px) {
  .sheet { min-height:0; padding:24px 18px; margin:0 auto 14px }
  .wide { overflow-x:auto }
  .wide table { min-width:690px }
  .ledger th:first-child, .comparison th:first-child { position:sticky; left:0; background:white; border-right:1px solid #d8deea }
  .wide:after { display:block; position:sticky; left:0; padding-top:4px; font-size:11px; color:#536079; content:"←  左右滑动查看其余列  →" }
  html[lang="en"] .wide:after { content:"←  Scroll to see all columns  →" }
  .section-head, figcaption, .title, header, footer { flex-wrap:wrap }
  .balance { overflow-x:auto; gap:16px }
  .balance div { white-space:nowrap }
  .metrics { grid-template-columns:repeat(2,1fr); row-gap:12px }
  .metrics > div:nth-child(3) { border:0 }
  h1 { font-size:23px }
}
@media screen and (min-width:736px) {
  .wide:after { display:none }
}
@media screen and (max-width:620px) {
  .profile { overflow:visible; padding:0 0 4px 10% }
  .profile .major { transform:translateY(7px) }
  .profile text { font-size:21px }
  .profile .minor { display:none }
  .balance { display:flex; flex-wrap:wrap; gap:6px }
}
@media print {
  body { background:white }
  .sheet { margin:0; padding:0; width:auto; min-height:274mm; box-shadow:none; break-after:page }
  .sheet:last-child { break-after:auto }
  .jobs tbody th { line-height:1.2; font-size:11px; padding-block:4px }
  .jobs:has(tr:nth-child(4)) tbody th { font-size:10.5px }
  .sheet:has(.jobs tr:nth-child(4)) section, .sheet:has(.jobs tr:nth-child(4)) figure { margin-top:14px }
  .notes { display:flex; flex-direction:column; flex:1; margin-bottom:12px }
  .notes i { flex:1; max-height:46px; border-bottom:1px dashed #bcc7d9 }
  tr, figure, aside { break-inside:avoid }
}
`
