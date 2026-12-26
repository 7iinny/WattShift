import { useState } from 'react'
import { TableProperties, FileDown, Sigma, Zap } from 'lucide-react'
import { HourButtons } from './Power.tsx'
import {
  download,
  fmt,
  short,
  money,
  jobTitle,
  time,
  planNames,
  type DashboardProps,
} from '../common.ts'
import { ledgerCSV } from '../core/files.ts'
export function Ledger(p: DashboardProps) {
  const { study, plan, planKey, hour, setHour, t } = p
  const [cash, toggle] = useState(false)
  const { rows, summary } = plan.simulation
  const { battery: b, hours } = study.scenario
  const r = rows[hour]
  const supply = r.grid + r.pv + r.discharge,
    demand = r.load + r.charge + r.curtailed
  const jobs = study.jobs.filter(
    (j, i) => hour >= plan.starts[i] && hour < plan.starts[i] + j.duration,
  )
  const left = hour ? rows[hour - 1].energy : b.capacity * b.minSoc
  const heads = cash
    ? [
        t('购电', 'Grid'),
        t('电价', 'Tariff'),
        t('购电费', 'Bill'),
        t('折旧', 'Wear'),
        t('成本', 'Cost'),
        t('碳强度', 'Factor'),
        t('购电排放', 'Emissions'),
      ]
    : [
        t('基础', 'Base'),
        t('任务', 'Jobs'),
        t('负荷', 'Load'),
        t('光伏', 'PV'),
        t('购电', 'Grid'),
        t('充电', 'Charge'),
        t('放电', 'Out'),
        t('弃光', 'Spill'),
        t('损耗', 'Loss'),
        t('期末储能', 'Stored'),
        'SOC',
      ]
  const units = cash
    ? ['kWh', '¥/kWh', '¥', '¥', '¥', 'kg/kWh', 'kg CO₂e']
    : ['kW', 'kW', 'kW', 'kW', 'kW', 'kW', 'kW', 'kW', 'kWh', 'kWh', '%']
  const cells = rows.map((o, h) =>
    cash
      ? [
          o.grid,
          o.price,
          o.grid * o.price,
          o.discharge * b.wear,
          o.cost,
          study.intensity[h],
          o.grid * study.intensity[h],
        ]
      : [
          hours[h].load,
          plan.jobLoad[h],
          o.load,
          o.pv,
          o.grid,
          o.charge,
          o.discharge,
          o.curtailed,
          o.loss,
          o.energy,
          b.capacity ? 100 * o.soc : null,
        ],
  )
  const totals = heads.map((_, k) =>
    cash && (k === 1 || k === 5)
      ? null
      : !cash && k >= 9
        ? cells.at(-1)![k]
        : cells.reduce((s, v) => s + (v[k] || 0), 0),
  )
  const val = (v: number | null, k: number) =>
    v == null ? '—' : short(v, cash && (k === 1 || k === 5) ? 4 : 2)
  return (
    <>
      <div className="ledger-head">
        <section className="panel hour-check">
          <div className="panel-title">
            <h2>
              <Zap />
              {t('一小时功率平衡', 'Hourly balance')}
            </h2>
            <HourButtons {...p} />
          </div>
          <div className="equation">
            <div>
              <small>{t('购电 + 光伏 + 放电', 'Grid + PV + discharge')}</small>
              <b>{[r.grid, r.pv, r.discharge].map((v) => short(v)).join(' + ')}</b>
            </div>
            <span>=</span>
            <div>
              <small>{t('负荷 + 充电 + 弃光', 'Load + charge + spill')}</small>
              <b>{[r.load, r.charge, r.curtailed].map((v) => short(v)).join(' + ')}</b>
            </div>
          </div>
          <div className="audit">
            <b>
              {time(hour)}–{time(hour + 1)}
            </b>
            <span>
              {jobs.map((j) => jobTitle(j, t)).join(' · ') || t('无任务运行', 'No active jobs')}
            </span>
            <b>
              {t('残差', 'Residual')} {fmt(supply - demand, 4)} kW
            </b>
          </div>
        </section>
        <section className="panel hour-check">
          <div className="panel-title">
            <h2>
              <Sigma />
              {t('能量与费用', 'Energy and cost')}
            </h2>
            <span className="badge">{planNames(t)[planKey]}</span>
          </div>
          <div className="audit-rows">
            <div>
              <span>{t('起始 → 期末', 'Stored energy')}</span>
              <b>
                {short(left)} → {short(r.energy)} kWh
              </b>
            </div>
            <div>
              <span>{t('转换损耗', 'Loss')}</span>
              <b>{short(r.loss)} kWh</b>
            </div>
            <div>
              <span>{t('购电费 + 放电折旧', 'Bill + wear')}</span>
              <b>
                {money(r.grid * r.price)} + {money(r.discharge * b.wear)} = {money(r.cost)}
              </b>
            </div>
            <div>
              <span>{t('购电排放', 'Grid emissions')}</span>
              <b>
                {short(r.grid)} × {short(study.intensity[hour], 4)} ≈{' '}
                {short(r.grid * study.intensity[hour])} kg
              </b>
            </div>
          </div>
        </section>
      </div>
      <section className="panel ledger">
        <div className="panel-title">
          <h2>
            <TableProperties />
            {t('24 小时明细', '24-hour entries')}
          </h2>
          <div className="tools">
            <div className="segments tiny">
              <button aria-pressed={!cash} onClick={() => toggle(false)}>
                {t('能量', 'Energy')}
              </button>
              <button aria-pressed={cash} onClick={() => toggle(true)}>
                {t('成本与排放', 'Cost & CO₂e')}
              </button>
            </div>
            <button
              className="outline"
              onClick={() => download('WattShift-' + planKey + '.csv', ledgerCSV(study, plan))}
            >
              <FileDown /> CSV
            </button>
          </div>
        </div>
        <p className="explain">
          {t(
            '选一行核对上方公式。每行 1 小时，功率列按小时累加后为 kWh。合计行中储能和 SOC 取日末值，费用按未舍入数据计算。',
            'Select a row to audit it. Hourly powers sum to kWh. The last two state columns show closing values in the total row. Totals use unrounded data.',
          )}
        </p>
        <div
          className="table-wrap"
          tabIndex={0}
          role="region"
          aria-label={t('逐时账本', 'Hourly ledger')}
        >
          <table>
            <thead>
              <tr>
                <th>{t('时刻', 'Hour')}</th>
                {heads.map((name, k) => (
                  <th key={name}>
                    {name}
                    <small>{units[k]}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {cells.map((line, h) => (
                <tr key={h} className={hour === h ? 'chosen' : ''} onClick={() => setHour(h)}>
                  <th scope="row">
                    <button className="text" aria-pressed={hour === h}>
                      {time(h)}
                    </button>
                  </th>
                  {line.map((v, k) => (
                    <td
                      key={k}
                      title={v == null ? '' : v.toString()}
                      className={v === 0 ? 'zero' : ''}
                    >
                      {val(v, k)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>{t('全天', 'Daily')}</th>
                {totals.map((v, k) => (
                  <td key={k}>{val(v, k)}</td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="plan-detail">
          <p>
            {t('购电', 'Grid')} <b>{fmt(summary.grid, 2)} kWh</b> · {t('弃光', 'Spill')}{' '}
            <b>{fmt(summary.curtailed, 2)} kWh</b>
          </p>
          <p>
            {t('全天成本', 'Total cost')} <b>{money(summary.cost)}</b> ·{' '}
            {t('购电排放', 'Grid emissions')} <b>{fmt(plan.emissions, 2)} kg CO₂e</b>
          </p>
        </div>
      </section>
    </>
  )
}
