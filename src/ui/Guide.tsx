import { useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  BatteryCharging,
  BookOpen,
  CircleCheck,
  FileDown,
  FileCode2,
  GraduationCap,
  Leaf,
  Network,
  Sigma,
  Sun,
} from 'lucide-react'
import type { Preset } from '../core/presets.ts'
import {
  download,
  jobTitle,
  money,
  objectives,
  range,
  short,
  sign,
  work,
  type DashboardProps,
  type Page,
} from '../common.ts'

const url = 'https://github.com/7iinny/WattShift/blob/main/'
export function Guide(p: DashboardProps & { run: (key: Preset, dest: Page) => void }) {
  const { t, run, study, solution, open } = p
  const { immediate, shift, battery, joint } = solution.plans
  const lessons = [
    {
      site: 'park',
      dest: 'schedule',
      icon: Sun,
      area: t('电力储能技术', 'Power storage'),
      question: t('为什么 11 点开工更便宜？', 'Why does an 11:00 start cost less?'),
      prompt: t(
        '先按 65 kW × 4 h 算出任务电量。拖动到 08:00，比较午间弃光和电费，再解锁并发回 EnergyStorageLab。',
        'Compute 65 kW × 4 h. Drag the job to 08:00, compare midday spill and costs, then unlock it and replay in EnergyStorageLab.',
      ),
      key: t(
        '光伏在中午集中，11:00–15:00 的任务能直接用掉部分余电。两站使用相同输入，联合成本应为 ¥918.51。',
        'Midday PV offsets the 11:00–15:00 run. Both tools should report ¥918.51 in the joint plan.',
      ),
    },
    {
      site: 'studio',
      dest: 'ledger',
      icon: BatteryCharging,
      area: t('电工电子学 · 工程热力学', 'Circuits · Thermodynamics'),
      question: t('电池少放出的电量去了哪里？', 'Where does the missing energy go?'),
      prompt: t(
        '在账本核算 17 时前后两行。用全天充电量减去放电量，核对全天转换损耗。将往返效率设为 100% 再算。',
        'Audit the hours around 17:00. Subtract total discharge from charge and check conversion losses. Repeat at 100% round-trip efficiency.',
      ),
      key: t(
        '首末 SOC 相同，全天充放电之差等于效率模型中的损耗。此处没有温度或老化机理，不能据此推算电芯温升。',
        'With equal boundary SOC the day’s difference is conversion loss. This efficiency model does not predict cell temperature or aging mechanisms.',
      ),
    },
    {
      site: 'campus',
      dest: 'compare',
      icon: Network,
      area: t('计算方法 · 智能电网', 'Numerical methods · Smart grids'),
      question: t('多开放一个并发名额有多大价值？', 'How much is a second slot worth?'),
      prompt: t(
        '记录串行时的可行组合数与联合成本，再把并发上限从 1 改为 2。扫描第二项任务的 10 点开工。并发增加前后可行组合和联合成本分别变了多少？',
        'Record the feasible count and joint cost for serial jobs. Raise parallelism from one to two and inspect the second job at 10:00. Compare feasible counts and joint costs.',
      ),
      key: t(
        '可行组合从 24 增至 72，联合成本下降约 7.83 元。基准也会变化，直接比较联合成本才能衡量并发名额的价值。',
        'Feasible schedules increase from 24 to 72. Joint cost drops about ¥7.83. The baseline changes too, so compare joint costs directly.',
      ),
    },
    {
      site: 'studio',
      dest: 'compare',
      icon: Leaf,
      area: t('电力经济 · 能源工程伦理', 'Power economics · Ethics'),
      question: t('价格最低的时段也最清洁吗？', 'Is the cheapest hour also the cleanest?'),
      prompt: t(
        '依次选择成本、排放、综合权衡。每轮记录成本、排放和峰值。对照成本优先下联合与基准两份账本，合计 00 时和 17 时的购电费、排放怎样变？',
        'Compare all three objectives. Log cost, emissions and peak. Using the cost objective, compare baseline and joint ledgers at 00:00 and 17:00. Sum the changes in bills and emissions.',
      ),
      key: t(
        '这两小时的购电费合计少了 76 元，购电排放却增加 22.4 kg。零点时电价更低，假设碳强度更高。试试 260 元/吨的综合目标。',
        'These two hours together save ¥76 on grid purchases but add 22.4 kg. The midnight rate is lower while its assumed factor is higher. Try ¥260/t.',
      ),
    },
    {
      site: 'cluster',
      dest: 'compare',
      icon: Sigma,
      area: t('Python · 科研训练', 'Python · Research practice'),
      question: t('能独立复算一份排程吗？', 'Can you reproduce a schedule?'),
      prompt: t(
        '导出完整结果，运行配套笔记本。把购电排放差分为用电量变化和购电时段变化，核对两项之和。',
        'Export full results and run the notebook. Split the emissions difference into volume and timing effects and check the sum.',
      ),
      key: t(
        '表格求和只能验账。要检查最优性，还需独立搜索可行开工组合，并用另一个求解器验证电池目标值。',
        'Accounting alone cannot prove optimality. Independently enumerate schedules and verify storage objective values with another solver.',
      ),
    },
    {
      site: 'residential',
      dest: 'schedule',
      icon: GraduationCap,
      area: t('智慧能源系统 · 实验设计', 'Energy systems · Experiments'),
      question: t('降低成本能顺便削峰吗？', 'Does lower cost guarantee peak shaving?'),
      prompt: t(
        '记录负荷和购电的最高时段。把任务锁到清晨再解锁，比较峰值与成本。尝试将夜间电价整体提高 20%。',
        'Find peak demand and peak grid hours. Lock the job early, then unlock it. Compare peak and cost. Try raising overnight tariffs by 20%.',
      ),
      key: t(
        '当前模型没有需量电费或并网容量约束。若低价时段集中充电，购电峰值可能上升。',
        'This model has no demand charges or grid cap. Concentrated charging in cheap hours can increase peak imports.',
      ),
    },
  ] as const
  const [answer, set] = useState('')
  const energy = work(study)
  const accepted = Number(answer) > 0 && Math.abs(Number(answer) - energy) <= 5e-7 * energy
  const report = () =>
    [
      '# WattShift · ' + t('实验记录', 'Experiment notes'),
      '',
      t('研究问题', 'Research question'),
      '',
      '…',
      '',
      t('目标', 'Objective') + ' · ' + objectives(t)[study.objective],
      t('并发上限', 'Concurrency') + ' · ' + study.parallel,
      t('电池', 'Battery') +
        ' · ' +
        study.scenario.battery.capacity +
        ' kWh / ' +
        study.scenario.battery.power +
        ' kW',
      t('联合开工', 'Joint starts'),
      '',
      ...study.jobs.map(
        (j, i) =>
          '- ' +
          jobTitle(j, t).replace(/[\\<>\[\]!`*_#|]/g, '\\$&') +
          ' · ' +
          range(joint.starts[i], j.duration) +
          ' · ' +
          j.power +
          ' kW',
      ),
      '',
      '| ' + t('方案', 'Plan') + ' | ¥ | kg CO₂e | kW |',
      '|---|---:|---:|---:|',
      ...Object.entries(solution.plans).map(
        ([id, o]) =>
          '| ' +
          id +
          ' | ' +
          short(o.cost, 4) +
          ' | ' +
          short(o.emissions, 4) +
          ' | ' +
          short(o.peak, 4) +
          ' |',
      ),
      '',
      t('只改变一个变量，记录第二次结果。', 'Change one variable and record the next result.'),
      '',
      '…',
      '',
      t(
        '用两行账本解释变化，写出假设和适用边界。',
        'Use two ledger rows to explain the change. Record assumptions and limits.',
      ),
      '',
      '…',
      '',
      t('提交时附上原始实验 JSON 和数据来源。', 'Attach the study JSON and data sources.'),
    ].join('\n')
  return (
    <>
      <section className="panel primer">
        <div className="panel-title">
          <h2>
            <BookOpen />
            {t('先做一次独立验算', 'Start with a check')}
          </h2>
          <button className="outline" onClick={() => download('WattShift-notes.md', report())}>
            <FileDown />
            {t('实验记录模板', 'Lab notes')}
          </button>
        </div>
        <div className="check-card">
          <div>
            <h3>
              {t(
                '只调整开工时间，任务总用电量是多少？',
                'What is the job energy if only start times move?',
              )}
            </h3>
            <p>{study.jobs.map((j) => j.power + ' kW × ' + j.duration + ' h').join(' + ')}</p>
          </div>
          <label className="input-box">
            <input
              type="number"
              min="0"
              step="any"
              value={answer}
              onChange={(e) => set(e.target.value)}
              placeholder={t('输入答案', 'Your answer')}
              aria-label={t('任务总用电量', 'Total job energy')}
            />
            <span>kWh</span>
          </label>
        </div>
        {answer && (
          <p className={accepted ? 'success' : 'hint'} role="status">
            {accepted ? (
              <>
                <CircleCheck />
                {t(
                  '正确。改变时刻能改变购电量，任务电量保持不变。',
                  'Correct. Grid imports can change while job energy stays constant.',
                )}
              </>
            ) : (
              t(
                '逐项计算功率乘以时长，再相加。请保留至少 7 位有效数字，不计基础负荷。',
                'Add power × duration for each job. Keep at least 7 significant digits and exclude base demand.',
              )
            )}
          </p>
        )}
        <p className="explain">
          {t('当前实验', 'Current study')} · {t('单独移时节省', 'Shift savings')}{' '}
          {money(immediate.cost - shift.cost)} · {t('单独储能节省', 'Storage savings')}{' '}
          {money(immediate.cost - battery.cost)} · {t('联合节省', 'Joint savings')}{' '}
          {money(immediate.cost - joint.cost)} · {t('购电排放变化', 'Emissions change')}{' '}
          {sign(joint.emissions - immediate.emissions, 2)} kg
        </p>
      </section>
      <div className="lesson-label">
        <h2>{t('六个可复现实验', 'Six experiments')}</h2>
        <span>{t('打开实验将载入预设，可撤销。', 'Opening a preset can be undone.')}</span>
      </div>
      <div className="lessons">
        {lessons.map(({ site, icon: Icon, dest, area, question, prompt, key }, i) => (
          <section className="panel lesson" key={i}>
            <div className="topic">
              <Icon /> 0{i + 1} · {area}
            </div>
            <h3>{question}</h3>
            <p>{prompt}</p>
            <details>
              <summary>{t('核对思路', 'Check your reasoning')}</summary>
              <p>{key}</p>
            </details>
            <button className="text" onClick={() => run(site, dest)}>
              {t('打开实验', 'Open study')}
              <ArrowRight />
            </button>
          </section>
        ))}
      </div>
      <section className="panel notes">
        <h2>
          <FileCode2 />
          {t('模型与复算', 'Model and verification')}
        </h2>
        <h3>{t('做了哪些简化？', 'Model assumptions')}</h3>
        <p>
          {t(
            '一天 24 个整点区间，已知负荷、光伏、电价和购电碳强度。不向电网售电，可以弃光。1 至 4 个恒功率连续任务，共用并发上限，不允许跨日。最多求解 24,000 个可行排程。',
            'One day in 24 hourly intervals with known demand, PV, price and grid factors. PV can be curtailed, with no grid export. One to four continuous, constant-power jobs share a concurrency limit. No overnight jobs. Up to 24,000 feasible schedules.',
          )}
        </p>
        <p>
          {t(
            '电池从最低 SOC 起步并回到同一状态。充放电单向效率取往返效率的平方根。电池电量变化 = 充电量 × 单向效率 − 放电量 ÷ 单向效率。折旧按交流侧放电量计算。',
            'Battery SOC starts and ends at the lower bound. One-way efficiency is the square root of round-trip efficiency. Stored energy changes by charge × efficiency − discharge ÷ efficiency. Wear is charged per AC kWh discharged.',
          )}
        </p>
        <h3>{t('优化哪个量？', 'What gets optimized?')}</h3>
        <p>
          {t(
            '成本为购电费加放电折旧。购电排放为每小时购电量乘以对应碳强度后求和。综合目标为成本加排放估值，千克换为吨后乘以假设碳价。峰值仅展示。示例均为合成数据，不代表实际电网、边际排放或全生命周期。',
            'Operating cost is electricity plus discharge wear. Multiply hourly imports by the matching grid factor and sum to obtain emissions. Blended adds emissions in tonnes times an assumed carbon price to cost. Peak is reported only. Synthetic examples do not estimate real grid, marginal or life-cycle emissions.',
          )}
        </p>
        <p>
          {t(
            '支持导入自有逐时数据。用于课程建模，不可作为实际设备控制、投资或碳核证依据。数据只在页面内计算，刷新前可导出 JSON 保存。',
            'You can import your own data. For teaching only, with no equipment control, investment or verified carbon accounting. Export JSON before refreshing to keep your study.',
          )}
        </p>
        <div className="note-links">
          <button className="text" onClick={() => open('output')}>
            <FileDown />
            {t('导出结果', 'Export results')}
          </button>
          {[
            ['examples/WattShift.ipynb', 'Jupyter'],
            ['docs/practical.md', t('上机指导', 'Practical')],
            ['docs/solver.md', t('算法原理', 'Solver')],
            ['docs/interop.md', 'EnergyStorageLab'],
            ['verification/README.md', t('独立验证', 'LP verification')],
          ].map(([path, label]) => (
            <a className="text" href={url + path} key={path} target="_blank" rel="noreferrer">
              {label}
              <ArrowUpRight />
            </a>
          ))}
        </div>
        <a href="#solar" className="text extra-experiment">
          <Sun />
          {t(
            '延伸实验 · 实际光伏低于预测 20%，开工承诺的代价是多少？',
            'PV experiment · What if production is 20% below forecast?',
          )}
        </a>
        <p className="hint">
          {t('当前任务用电合计', 'Job energy')} {Number(energy.toPrecision(12))} kWh
        </p>
      </section>
    </>
  )
}
