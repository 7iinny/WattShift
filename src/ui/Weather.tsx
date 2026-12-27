import { useEffect, useState } from 'react'
import { ArrowUpRight, ChartColumn, CloudSun, FileDown, FlaskConical, Sun } from 'lucide-react'
import { version } from '../../package.json'
import { reportHTML } from '../report.ts'
import { compute, samplePV, type Sample } from '../compute.ts'
import { factors, scalePV, type Sensitivity } from '../core/sensitivity.ts'
import {
  download,
  fmt,
  jobTitle,
  money,
  objectives,
  range,
  scoreText,
  short,
  sign,
  time,
  userMessage,
  type DashboardProps,
} from '../common.ts'
import type { Study } from '../core/types.ts'

function csv(data: Sample[], study: Study) {
  const columns = [
    'pv_factor',
    'objective',
    'pv_kwh',
    'commitment_penalty',
    'unit',
    'policy',
    'cost_cny',
    'grid_kg_co2e',
    'peak_kw',
    'objective_value',
    ...study.jobs.map((_, k) => 'job_' + (k + 1) + '_start'),
  ]
  const rows = data.flatMap(({ point: v }) =>
    !v
      ? []
      : [v.committed, v.flexible].map((p, k) => [
          v.factor,
          study.objective,
          v.pv,
          v.penalty,
          study.objective === 'carbon' ? 'kg_CO2e' : 'CNY',
          k ? 'reschedule' : 'keep_starts',
          p.cost,
          p.emissions,
          p.peak,
          p.score,
          ...p.starts,
        ]),
  )
  return [columns, ...rows].map((r) => r.join(',')).join('\r\n')
}
type Props = DashboardProps & { inspect: (study: Study) => void }

function Outcome({ p, v, locked }: { p: Props; v: Sensitivity; locked: boolean }) {
  const { t, study, inspect } = p
  const item = locked ? v.committed : v.flexible
  const data = scalePV(study, v.factor)
  const changed = study.jobs.filter((_, i) => v.committed.starts[i] !== v.flexible.starts[i]).length
  const [saving, setSaving] = useState(false)
  if (locked) data.jobs = data.jobs.map((j, i) => ({ ...j, fixed: item.starts[i] }))
  async function save() {
    setSaving(true)
    try {
      const solution = await compute(data)
      download(
        'WattShift-PV-' + Math.round(v.factor * 100) + '-' + (locked ? 'A' : 'B') + '.html',
        reportHTML(data, solution, 'joint', p.en, version),
      )
    } catch (err) {
      p.notify(userMessage(err, t))
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className="panel experiment">
      <div className="panel-title">
        <h2>
          <span>{locked ? 'A' : 'B'}</span>
          {locked
            ? t('保留开工承诺', 'Keep committed starts')
            : t('允许重新排程', 'Allow rescheduling')}
        </h2>
        <button className="text" onClick={() => inspect(data)}>
          {t('载入账本', 'Load ledger')}
          <ArrowUpRight />
        </button>
      </div>
      <p className="explain">
        {locked
          ? t(
              '沿用原联合排程，电池按变化后的光伏重新调度。',
              'Keep the original joint starts. Re-dispatch storage with realized PV.',
            )
          : t(
              '遵守已有锁定并重排，开工有变化的任务数为 ',
              'Re-optimize within existing locks. Jobs with new start times · ',
            ) + changed}
      </p>
      <div className="weather-result">
        <span>
          {objectives(t)[study.objective]} · {t('目标值', 'Objective')}
        </span>
        <b>{scoreText(item, study.objective)}</b>
      </div>
      <div className="triple">
        <div>
          <small>{t('运行成本', 'Cost')}</small>
          <b>{money(item.cost)}</b>
        </div>
        <div>
          <small>{t('购电排放', 'Grid CO₂e')}</small>
          <b>{fmt(item.emissions, 2)} kg</b>
        </div>
        <div>
          <small>{t('峰值', 'Peak')}</small>
          <b>{fmt(item.peak)} kW</b>
        </div>
      </div>
      {study.jobs.map((j, i) => (
        <div className="small-job" key={j.id}>
          <b>{jobTitle(j, t)}</b>
          <span className={!locked && item.starts[i] !== v.committed.starts[i] ? 'ink-green' : ''}>
            {range(item.starts[i], j.duration)}
          </span>
        </div>
      ))}
      <button className="text stress-report" onClick={save} disabled={saving}>
        <FileDown />
        {saving ? t('计算中…', 'Solving…') : t('下载本组报告', 'Download this report')} ·{' '}
        {locked ? 'A' : 'B'} · {v.factor * 100}%
      </button>
    </section>
  )
}
export function Weather(p: Props) {
  const { study, t, solution } = p
  const [request, update] = useState<{ study: Study; values: Sample[] }>()
  const [factor, select] = useState(0.8)
  const initial = solution.plans.joint
  useEffect(
    () => samplePV(study, initial.starts, (values) => update({ study, values })),
    [study, initial],
  )
  const samples =
    request?.study === study ? [...request.values].sort((a, b) => a.factor - b.factor) : []
  const at = (n: number) => samples.find((x) => x.factor === n)
  const sample = at(factor),
    current = sample?.point
  const max = Math.max(0, ...samples.map((s) => s.point?.penalty ?? 0))
  const unit = study.objective === 'carbon' ? 'kg' : '¥'
  const pv = study.scenario.hours.map((h) => h.pv)
  const mx = Math.max(0, ...pv)
  const total = pv.reduce((s, x) => s + x, 0)
  const errors = samples.filter((s) => s.error)
  const ready = samples.length === factors.length
  return (
    <>
      <section className="panel weather-panel">
        <div className="panel-title">
          <h2>
            <CloudSun />
            {t('日照不及预期，重排能改善多少？', 'What if the PV forecast is wrong?')}
          </h2>
          <button
            className="outline"
            disabled={!ready}
            onClick={() => download('WattShift-solar.csv', csv(samples, study))}
          >
            <FileDown /> CSV
          </button>
        </div>
        <p className="explain">
          {t(
            '把输入光伏曲线当作原预测，根据它确定联合方案的开工时刻。假设一天中每小时的实际光伏都是预测的同一倍数，比较能否重新排程。',
            'Treat the input PV as a day-ahead forecast. Commit the joint starts, scale all hourly PV by one factor, then compare keeping and revising those starts.',
          )}
        </p>
        <div className="weather-grid">
          <div>
            <div className="weather-bar">
              <h3>
                <Sun />
                {t('实际光伏 / 原预测', 'Realized / forecast PV')}
              </h3>
              <b>{factor * 100}%</b>
            </div>
            <div className="factors" role="group" aria-label={t('光伏倍率', 'PV scale')}>
              {factors.map((n) => (
                <button
                  key={n}
                  aria-pressed={factor === n}
                  onClick={() => select(n)}
                  disabled={!!at(n)?.error}
                >
                  {n * 100}%
                </button>
              ))}
            </div>
            <div
              className="sun-bars"
              role="img"
              aria-label={t(
                '24 小时光伏功率对照，预测和实际',
                '24 hourly PV powers, original and realized',
              )}
            >
              {pv.map((v, h) => (
                <div key={h} title={time(h) + ' · ' + short(v) + ' / ' + short(v * factor) + ' kW'}>
                  <i style={{ height: mx ? ((v / mx) * 100) / 1.5 + '%' : 0 }} />
                  <i style={{ height: mx ? (((factor * v) / mx) * 100) / 1.5 + '%' : 0 }} />
                  {h % 6 === 0 && <small>{time(h)}</small>}
                </div>
              ))}
              <small>{time(24)}</small>
            </div>
            <div className="legend">
              <span>
                <i style={{ background: 'var(--slate-8)' }} />
                {t('预测', 'Forecast')} <b>{fmt(total)} kWh</b>
              </span>
              <span>
                <i style={{ background: 'var(--sun)' }} />
                {t('实际', 'Realized')} <b>{fmt(total * factor)} kWh</b>
              </span>
            </div>
          </div>
          <div>
            <div className="weather-bar">
              <h3>
                <ChartColumn />
                {t('开工承诺代价', 'Commitment penalty')} · {unit}
              </h3>
              <span className="badge">
                {samples.length} / {factors.length}
              </span>
            </div>
            <div className="regret" aria-busy={!ready}>
              {factors.map((n) => {
                const value = at(n)?.point
                return (
                  <button
                    key={n}
                    onClick={() => select(n)}
                    aria-pressed={factor === n}
                    disabled={!!at(n)?.error}
                  >
                    <span>{n * 100}%</span>
                    <i>
                      <i
                        style={{ width: value && max > 0 ? (value.penalty * 100) / max + '%' : 0 }}
                      />
                    </i>
                    <b>{value ? fmt(value.penalty, 2) : at(n)?.error ? '—' : '…'}</b>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
        {errors.length > 0 && (
          <p className="error">
            {t('无法计算的倍率已从导出中排除。', 'Excluded from export · ')}
            {errors.map((e) => e.factor * 100 + '%').join(', ')} ·{' '}
            {errors.every((e) => e.error === 'pv-limit')
              ? t('缩放后光伏超过输入上限。', 'PV exceeds the permitted input range.')
              : errors.some((e) => e.error === 'network')
                ? t(
                    '至少一组固定开工结果不能满足净购电上限。',
                    'At least one committed schedule cannot meet the import ceilings.',
                  )
                : t('检查场景参数。', 'Check the study inputs.')}
          </p>
        )}
        {mx === 0 && (
          <p className="note">
            {t(
              '原场景没有光伏，改变倍率也不会增加发电。',
              'Zero forecast PV stays zero at every scale.',
            )}
          </p>
        )}
        {current && (
          <div className="insight" role="status">
            <FlaskConical />
            <span>
              {t('重排带来的目标改善 ', 'Rescheduling improves the objective by ')}
              <b>
                {fmt(current.penalty, 2)} {unit}
              </b>{' '}
              · {t('购电排放变化 ', 'Grid emissions ')}
              <b>{sign(current.flexible.emissions - current.committed.emissions, 2)} kg</b> ·{' '}
              {t('峰值变化 ', 'Peak ')}
              <b>{sign(current.flexible.peak - current.committed.peak)} kW</b>
            </span>
          </div>
        )}
      </section>
      {current ? (
        <div className="pair-panels">
          <Outcome p={p} v={current} locked />
          <Outcome p={p} v={current} locked={false} />
        </div>
      ) : (
        <p role="status" className="note">
          {sample?.error
            ? t('请选择有效倍率。', 'Choose an available scale.')
            : t('正在计算两份排程…', 'Computing both schedules…')}
        </p>
      )}
      <section className="panel notes">
        <h3>{t('如何解释代价？', 'Interpreting the penalty')}</h3>
        <p>
          {t(
            '两组都事先知道变化后的全天光伏，并按相同规则重排电池。代价等于 A 的目标值减去 B 的目标值，衡量开工灵活性的价值。成本与综合目标用元，排放目标用 kg CO₂e。六个倍率只代表六种假设，没有概率权重。',
            'Both cases know the same full day of revised PV before dispatching storage. A minus B values start flexibility, in CNY for cost and blended or kg CO₂e for emissions. The six scenarios have no probability weights.',
          )}
        </p>
        <p>
          {t(
            '载入账本会切换到选中的日照条件，可撤销。A 会额外锁定全部开工。B 只保留原来的手动锁定。导出此页的 CSV 可保存两组对照。',
            'Loading a ledger applies the selected PV scenario. A locks all starts. B keeps only prior manual locks. Undo restores the input. Use this panel’s CSV to save both.',
          )}
        </p>
      </section>
    </>
  )
}
