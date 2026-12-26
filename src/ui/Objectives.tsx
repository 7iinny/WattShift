import { useEffect, useState } from 'react'
import { ChartColumnDecreasing, Check, FileDown } from 'lucide-react'
import { compute } from '../compute.ts'
import {
  download,
  fmt,
  money,
  objectives,
  sign,
  userMessage,
  time,
  type DashboardProps,
} from '../common.ts'
import type { Objective, Plan, Study, Solution } from '../core/types.ts'

const modes: Objective[] = ['cost', 'carbon', 'blended']
type Comparison = Record<Objective, Plan>
const cache = new WeakMap<Study, Promise<Comparison>>()
function compare(study: Study, solution: Solution) {
  const saved = cache.get(study)
  if (saved) return saved
  const request = Promise.all(
    modes.map(async (objective) => {
      const next = objective === study.objective ? solution : await compute({ ...study, objective })
      return [objective, next.plans.joint] as const
    }),
  ).then((results) => Object.fromEntries(results) as Comparison)
  cache.set(study, request)
  return request
}

function table(data: Comparison, study: Study) {
  const columns = [
    'objective',
    'cost_cny',
    'grid_kg_co2e',
    'peak_kw',
    'grid_kwh',
    'carbon_price_cny_per_t',
    'blended_cny',
    ...study.jobs.map((_, i) => 'job_' + (i + 1) + '_start'),
  ]
  return [
    columns,
    ...modes.map((key) => {
      const p = data[key]
      return [
        key,
        p.cost,
        p.emissions,
        p.peak,
        p.simulation.summary.grid,
        study.carbonPrice,
        p.cost + (p.emissions * study.carbonPrice) / 1000,
        ...p.starts,
      ]
    }),
  ]
    .map((r) => r.join(','))
    .join('\r\n')
}
export function Objectives({ study, solution, t, apply }: DashboardProps) {
  const [result, set] = useState<{ study: Study; data?: Comparison; error?: unknown }>()
  useEffect(() => {
    let current = true
    compare(study, solution).then(
      (data) => {
        if (current) set({ study, data })
      },
      (error) => {
        if (current) set({ study, error })
      },
    )
    return () => {
      current = false
    }
  }, [study, solution])
  const data = result?.study === study ? result.data : undefined
  const err = result?.study === study && result.error
  const drop = data ? data.cost.emissions - data.carbon.emissions : 0
  const penalty = data ? data.carbon.cost - data.cost.cost : 0
  const blendedSavings = data ? data.cost.emissions - data.blended.emissions : 0
  return (
    <section className="panel multi">
      <div className="panel-title">
        <h2>
          <ChartColumnDecreasing />
          {t('同一场景，三个目标', 'One study, three objectives')}
        </h2>
        <button
          className="outline"
          disabled={!data}
          onClick={() => {
            if (data) download('WattShift-objectives.csv', table(data, study))
          }}
        >
          <FileDown /> CSV
        </button>
      </div>
      <p className="explain">
        {t(
          '保持任务、锁定、负荷和电池不变，分别求联合最优。最后一列用同一假设碳价重估三组结果。选择行首可切换目标。',
          'Joint solutions share jobs, locks, demand and storage. The last column revalues all three with one carbon price. Select an objective to use it.',
        )}
      </p>
      {err ? (
        <p className="error">{userMessage(err, t)}</p>
      ) : !data ? (
        <p role="status" className="note">
          {t('正在复算其余目标…', 'Solving the other objectives…')}
        </p>
      ) : (
        <>
          <div
            className="table-wrap"
            role="region"
            aria-label={t('调度目标对照', 'Objective comparison')}
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  <th>{t('优先目标', 'Objective')}</th>
                  <th>{t('开工', 'Starts')}</th>
                  <th>{t('成本', 'Cost')}</th>
                  <th>{t('排放', 'Emissions')} · kg</th>
                  <th>{t('购电', 'Grid')} · kWh</th>
                  <th>{t('峰值', 'Peak')} · kW</th>
                  <th>
                    {t('综合值', 'Blended')} · ¥{study.carbonPrice}/t
                  </th>
                </tr>
              </thead>
              <tbody>
                {modes.map((key) => {
                  const p = data[key],
                    selected = key === study.objective
                  return (
                    <tr
                      className={selected ? 'chosen' : ''}
                      key={key}
                      onClick={() => {
                        if (!selected) apply({ ...study, objective: key })
                      }}
                    >
                      <th scope="row">
                        <button className="text" aria-pressed={selected}>
                          {selected ? <Check /> : <i />}
                          {objectives(t)[key]}
                        </button>
                      </th>
                      <td>{p.starts.map(time).join(' · ')}</td>
                      <td className={key === 'cost' ? 'ink-green' : ''}>{money(p.cost)}</td>
                      <td className={key === 'carbon' ? 'ink-green' : ''}>{fmt(p.emissions, 2)}</td>
                      <td>{fmt(p.simulation.summary.grid, 2)}</td>
                      <td>{fmt(p.peak)}</td>
                      <td className={key === 'blended' ? 'ink-green' : ''}>
                        {money(p.cost + (p.emissions * study.carbonPrice) / 1000)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="econ">
            <div>
              <h3>{t('从成本优先切换到排放优先', 'Cost to emissions optimum')}</h3>
              <p>
                {t('成本变化 ', 'Cost change ')}
                <b>
                  {sign(penalty, 2)} {t('元', 'CNY')}
                </b>{' '}
                · {t('排放变化 ', 'Emissions change ')}
                <b>{sign(-drop, 2)} kg</b>
              </p>
              <p>
                {drop > 0.005
                  ? t(
                      '这两个方案之间，每减排一吨平均增加成本 ',
                      'Between these plans, the average extra cost per tonne avoided is ',
                    ) +
                    money((Math.max(0, penalty) * 1000) / drop) +
                    t('。', '.')
                  : t(
                      '购电排放几乎相同，不计算单位减排成本。',
                      'Grid emissions are nearly equal. No per-tonne estimate.',
                    )}
              </p>
            </div>
            <div>
              <h3>{t('综合权衡改变了什么？', 'What changed under blending?')}</h3>
              <p>
                {t('相对成本优先，排放变化 ', 'Versus cost, emissions change by ')}
                <b>{sign(-blendedSavings, 2)} kg</b> · {t('峰值变化 ', 'Peak change ')}
                <b>{sign(data.blended.peak - data.cost.peak)} kW</b>
              </p>
              <p>
                {t(
                  '综合值 = 购电费 + 折旧 + 购电排放（吨）× 假设碳价。',
                  'Blended value = bill + wear + emissions (tonnes) × carbon price.',
                )}
              </p>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
