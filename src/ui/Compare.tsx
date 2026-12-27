import { useState } from 'react'
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  ChevronDown,
  CircleCheck,
  Clock3,
  FileDown,
  Lightbulb,
  LockKeyhole,
  LockKeyholeOpen,
  ScanLine,
} from 'lucide-react'
import { planKeys, scanCSV } from '../core/files.ts'
import {
  download,
  fmt,
  jobTitle,
  meaning,
  money,
  objectives,
  planNames,
  range,
  scoreText,
  short,
  sign,
  time,
  type DashboardProps,
} from '../common.ts'
import { Objectives } from './Objectives.tsx'
import type { Candidate } from '../core/types.ts'

function Scan({ t, solution, study, focus, setFocus, apply, setHour }: DashboardProps) {
  const job = study.jobs[focus]
  const row = solution.byStart[focus]
  const best = solution.plans.joint
  const [preview, show] = useState<{ row: typeof row; hour: number } | null>(null)
  const h = preview?.row === row ? preview.hour : null
  const start = h !== null && row[h] ? h : best.starts[focus]
  const item = row[start]!
  const fixed = job.fixed != null
  const unit = study.objective === 'carbon' ? 'kg' : '¥'
  const change = (v: Candidate) => Math.max(0, v.score - best.score)
  const delta = change(item)
  const max = Math.max(...row.map((v) => (v ? change(v) : 0)))
  const label = (v: Candidate) => scoreText(v, study.objective)
  function toggle() {
    apply({
      ...study,
      jobs: study.jobs.map((j, i) => (i !== focus ? j : { ...job, fixed: fixed ? null : start })),
    })
    show(null)
  }
  return (
    <section className="panel scan">
      <div className="panel-title">
        <h2>
          <Clock3 />
          {t('开工时刻扫描', 'Start-time scan')}
        </h2>
        <label className="plan-select">
          {jobTitle(job, t)}
          <ChevronDown />
          <select
            value={focus}
            aria-label={t('选择扫描任务', 'Scanned job')}
            onChange={(e) => {
              setFocus(+e.target.value)
              show(null)
            }}
          >
            {study.jobs.map((j, i) => (
              <option value={i} key={j.id}>
                {jobTitle(j, t)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="explain">
        {t(
          '只指定这一项的开工时间，重新优化其余任务和电池。柱高表示目标值比联合最优多多少。灰色时段不可选。',
          'Fix one start, then re-optimize the other jobs and battery. Height measures the penalty relative to the joint optimum. Gray hours are unavailable.',
        )}
      </p>
      <div className="scan-info">
        <label className="plan-select">
          {range(start, job.duration)}
          <ChevronDown />
          <select
            value={start}
            aria-label={t('可行开工时刻', 'Feasible start time')}
            onChange={(e) => {
              const hour = +e.target.value
              show({ row, hour })
              setHour(hour)
            }}
          >
            {row.map(
              (o, k) =>
                o && (
                  <option key={k} value={k}>
                    {range(k, job.duration)}
                  </option>
                ),
            )}
          </select>
        </label>
        <span>
          {objectives(t)[study.objective]} · {label(item)}
        </span>
        <b className={delta < 0.005 ? 'ink-green' : 'ink-orange'}>
          {delta < 0.005
            ? t('接近或达到最优', 'At or near optimum')
            : '+' + short(delta) + ' ' + unit}
        </b>
      </div>
      <div className="scan-plot">
        {row.map((v, i) => (
          <button
            key={i}
            className={i === start ? 'picked' : ''}
            disabled={!v}
            title={time(i) + ' · ' + (v ? label(v) : t('不可行', 'Unavailable'))}
            aria-label={time(i) + ' · ' + (v ? label(v) : t('不可行', 'Unavailable'))}
            aria-pressed={i === start}
            onClick={() => {
              show({ row, hour: i })
              setHour(i)
            }}
          >
            <i
              style={{
                height: v
                  ? change(v) === 0
                    ? '2px'
                    : Math.max(0, (change(v) / (max || 1)) * 100) + '%'
                  : '100%',
              }}
            />
            {i % 3 === 0 && <span>{time(i).slice(0, 2)}</span>}
          </button>
        ))}
      </div>
      <p className="preview-choices">
        {t('预览开工', 'Preview')} · <b>{item.starts.map(time).join(' · ')}</b> ·{' '}
        {t('锁定后更新账本和基准。', 'Lock to update the ledger and baseline.')}
      </p>
      <div className="triple">
        <div>
          <small>{t('全天成本', 'Cost')}</small>
          <b>{money(item.cost)}</b>
        </div>
        <div>
          <small>{t('购电排放', 'Grid emissions')}</small>
          <b>{fmt(item.emissions, 2)} kg</b>
        </div>
        <div>
          <small>{t('购电峰值', 'Peak grid')}</small>
          <b>{fmt(item.peak)} kW</b>
        </div>
      </div>
      <div className="section-label">
        <button
          className="text"
          onClick={() => download('WattShift-starts.csv', scanCSV(study, solution))}
        >
          <FileDown />
          {t('扫描表', 'CSV')}
        </button>
        <button className="outline" onClick={toggle}>
          {fixed ? <LockKeyholeOpen /> : <LockKeyhole />}
          {fixed ? t('解锁任务', 'Unlock job') : t('锁定到 ', 'Lock at ') + time(start)}
        </button>
      </div>
    </section>
  )
}

function Trade({ t, solution, study, apply }: DashboardProps) {
  const { frontier: points } = solution
  const current = solution.plans.joint
  const [choice, pick] = useState({ points, i: 0 })
  const i = choice.points === points ? choice.i : 0
  const choose = (next: number) => pick({ points, i: next })
  const index = Math.min(i, points.length - 1)
  const v = points[index]
  const minX = Math.min(points[0].cost, current.cost),
    maxX = Math.max(points.at(-1)!.cost, current.cost)
  const minY = Math.min(points.at(-1)!.emissions, current.emissions),
    maxY = Math.max(points[0].emissions, current.emissions)
  const point = (k: Candidate) => [
    maxX === minX ? 223 : 68 + (314 * (k.cost - minX)) / (maxX - minX),
    maxY === minY ? 83 : 146 - (123 * (k.emissions - minY)) / (maxY - minY),
  ]
  const [x, y] = point(v),
    [cx, cy] = point(current)
  const step = Math.max(1, Math.ceil(points.length / 60))
  const details = study.jobs.map((j, k) => jobTitle(j, t) + ' ' + time(v.starts[k])).join(' · ')
  const fixed = study.jobs.every((j, k) => j.fixed === v.starts[k])
  return (
    <section className="panel trade">
      <div className="panel-title">
        <h2>
          <ChartNoAxesCombined />
          {t('成本与排放', 'Cost vs emissions')}
        </h2>
        <span className="badge">
          {points.length} {t('组', 'pairs')}
        </span>
      </div>
      <p className="explain">
        {t(
          '每个排程只按当前目标求解一次。若另一点成本和排放都不高、至少一项更低，则剔除原点。空圈代表联合最优，平局取较早开工，可能落在保留点之外。',
          'Solve storage once per schedule. Drop any pair another matches or beats in both metrics and beats in at least one. The joint plan (ring) breaks ties by earlier starts and may lie outside this set.',
        )}
      </p>
      <div className="trade-plot">
        <svg
          viewBox="0 0 428 179"
          role="img"
          aria-label={t('横轴全天成本，纵轴购电排放', 'X is cost, Y is grid emissions')}
        >
          <text x="12" y="12">
            kg CO₂e
          </text>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <path
                className="gridline"
                d={`M68 ${146 - 123 * f}H382 M${68 + 314 * f} 23V146`}
                strokeDasharray="3 3"
              />
              {(maxY !== minY || f === 0.5) && (
                <text x="60" y={150 - 123 * f} textAnchor="end">
                  {short(minY + (maxY - minY) * f, maxY - minY < 5 ? 2 : 0)}
                </text>
              )}
              {(maxX !== minX || f === 0.5) && (
                <text x={68 + 314 * f} y="166" textAnchor="middle">
                  {'¥' + short(minX + (maxX - minX) * f, maxX - minX < 5 ? 2 : 0)}
                </text>
              )}
            </g>
          ))}
          {points.map((k, j) =>
            j % step === 0 || j === points.length - 1 ? (
              <circle
                key={j}
                cx={point(k)[0]}
                cy={point(k)[1]}
                r="4.6"
                fill="var(--primary)"
                opacity=".5"
                onClick={() => choose(j)}
              />
            ) : null,
          )}
          <circle cx={cx} cy={cy} fill="none" stroke="var(--primary)" strokeWidth="2" r="8" />
          <circle
            cx={x}
            cy={y}
            fill="var(--secondary)"
            stroke="var(--card)"
            strokeWidth="1.5"
            r="6.2"
          />
        </svg>
        <input
          type="range"
          aria-label={t('查看另一组排程', 'Explore pairs')}
          min={0}
          max={points.length - 1}
          value={index}
          disabled={points.length < 2}
          onChange={(e) => choose(+e.target.value)}
          aria-valuetext={money(v.cost) + ' · ' + fmt(v.emissions, 2) + ' kg'}
        />
      </div>
      <div className="pair-info">
        <b>
          {money(v.cost)} · {fmt(v.emissions, 2)} kg
        </b>
        <span>{details}</span>
      </div>
      <div className="section-label">
        <small>{t('锁定后基准也会重算', 'Locks change the baseline')}</small>
        <button
          className="outline"
          disabled={fixed}
          onClick={() =>
            apply({ ...study, jobs: study.jobs.map((j, k) => ({ ...j, fixed: v.starts[k] })) })
          }
        >
          <LockKeyhole />
          {t('锁定此排程', 'Lock starts')}
        </button>
      </div>
    </section>
  )
}

export function Compare(p: DashboardProps) {
  const {
    t,
    solution: { plans },
    planKey,
    plan,
    study,
    selectPlan,
  } = p
  const ref = plans.immediate
  const moneyGap = plans.shift.cost + plans.battery.cost - ref.cost - plans.joint.cost
  const { bill, degradation } = plan.simulation.summary
  const price = study.carbonPrice
  return (
    <>
      <section className="panel compare-panel">
        <div className="panel-title">
          <h2>
            <ScanLine />
            {t('四种方案对照', 'Four-plan comparison')}
          </h2>
          <a href="#ledger" className="text">
            {t('查看所选账本', 'Selected ledger')}
            <ArrowUpRight />
          </a>
        </div>
        <p className="explain">
          {study.importCaps
            ? t(
                '四组使用同一批任务和手动锁定。仅联合优化受净购电上限约束，其余三组可超限。',
                'All plans share jobs and locks. Only the joint plan enforces import caps. The other three may exceed them.',
              )
            : t(
                '四组使用同一批任务和边界条件，所有方案都遵守手动锁定。基准按任务顺序取最早可行组合。',
                'All plans share jobs, constraints and locks. The baseline uses the first feasible schedule in job order.',
              )}
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('方案', 'Plan')}</th>
                <th>{t('开工时刻', 'Starts')}</th>
                <th>{t('全天成本', 'Cost')}</th>
                <th>{t('较基准', 'Δ cost')}</th>
                <th>{t('排放', 'Emissions')} · kg</th>
                <th>{t('峰值', 'Peak')} · kW</th>
                <th>{t('目标值', 'Objective')}</th>
              </tr>
            </thead>
            <tbody>
              {planKeys.map((k) => {
                const item = plans[k],
                  chosen = planKey === k
                return (
                  <tr className={chosen ? 'chosen' : ''} key={k} onClick={() => selectPlan(k)}>
                    <th scope="row">
                      <button className="text" aria-pressed={chosen}>
                        {chosen ? <CircleCheck /> : <i />}
                        {planNames(t)[k]}
                      </button>
                    </th>
                    <td>{item.starts.map(time).join(' · ')}</td>
                    <td>
                      <b>{money(item.cost)}</b>
                    </td>
                    <td
                      className={
                        item.cost < ref.cost - 0.005
                          ? 'ink-green'
                          : item.cost > ref.cost + 0.005
                            ? 'ink-orange'
                            : ''
                      }
                    >
                      {k === 'immediate' ? '—' : sign(item.cost - ref.cost, 2)}
                    </td>
                    <td>{fmt(item.emissions, 2)}</td>
                    <td>{fmt(item.peak)}</td>
                    <td>{scoreText(item, study.objective)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="plan-detail">
          <p>
            <b>{planNames(t)[planKey]}</b> · {meaning(t)[planKey]}
          </p>
          <p>
            {t('购电', 'Bill')} {money(bill)} + {t('折旧', 'Wear')} {money(degradation)}
            {study.objective === 'blended' && (
              <>
                {' '}
                + {t('碳估值', 'CO₂e')} {money((price * plan.emissions) / 1000)}
              </>
            )}
          </p>
        </div>
        <p className="insight">
          <Lightbulb />
          <span>
            {t('联合成本变化', 'Joint cost change')}{' '}
            <b>
              {sign(plans.joint.cost - ref.cost, 2)} {t('元', 'CNY')}
            </b>{' '}
            · {t('联合节省减去两项单独节省', 'Interaction vs sum')}{' '}
            <b>
              {sign(moneyGap, 2)} {t('元', 'CNY')}
            </b>{' '}
            · {t('购电排放变化', 'Emissions change')}{' '}
            <b>{sign(plans.joint.emissions - ref.emissions, 2)} kg</b>
            {study.importCaps
              ? t(
                  '。差额也包含净购电限额的影响。',
                  '. The difference also reflects the import ceilings.',
                )
              : t(
                  '。移时会改变光伏余量和电池可用的价差。',
                  '. Shifting changes surplus PV and arbitrage opportunities.',
                )}
          </span>
        </p>
      </section>
      <div className="pair-panels">
        <Scan {...p} />
        <Trade {...p} />
      </div>
      <Objectives {...p} />
    </>
  )
}
