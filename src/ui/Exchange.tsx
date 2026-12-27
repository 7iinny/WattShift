import { useState, useRef, useEffect } from 'react'
import {
  ArrowLeftRight,
  ArrowUpRight,
  ClipboardPaste,
  FileChartColumn,
  FileDown,
  FileJson,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Link2,
  Upload,
  X,
} from 'lucide-react'
import { ActionBar, Modal, type EditProps } from './Controls.tsx'
import {
  parseCSV,
  parseJSON,
  inputsCSV,
  resultJSON,
  studyFile,
  replayProfile,
  ledgerCSV,
  scanCSV,
  labProfile,
  type Dataset,
  type Transfer,
  csvLimit,
  jsonLimit,
} from '../core/files.ts'
import { sendProfile } from '../bridge.ts'
import { isHosted, transfer } from '../packLink.ts'
import {
  download,
  fmt,
  jobTitle,
  objectives,
  openError,
  work,
  short,
  planNames,
  userMessage,
  range,
  type T,
} from '../common.ts'
import { reportHTML } from '../report.ts'
import { version } from '../../package.json'
import type { Study, Row } from '../core/types.ts'

export const labURL = 'https://7iinny.github.io/EnergyStorageLab/#wattshift'
const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n'
export function Exports(p: EditProps & { warning?: string }) {
  const { study, t, en, plan, solution, planKey, close, open } = p
  const [sending, setSending] = useState(false)
  const [message, notify] = useState('')
  async function sendPlan(peer: 'scope' | 'replay') {
    setSending(true)
    notify('')
    const name = peer === 'scope' ? 'FeederScope' : 'PackReplay'
    try {
      await transfer('wattshift', peer, replayProfile(study, solution))
      notify(t('联合计划已送到 ' + name + '。', 'Joint plan received by ' + name + '.'))
    } catch {
      notify(
        t(
          '未能送达，请下载“完整计算结果”并在 ' + name + ' 最新版导入。',
          'Transfer failed. Download Full results and import them into the latest ' + name + '.',
        ),
      )
    } finally {
      setSending(false)
    }
  }
  const options = [
    {
      icon: FileChartColumn,
      label: t('两页实验报告', 'Two-page lab report'),
      desc: t('排程、对照与逐时账本，可直接打印', 'Schedule, comparisons and ledger for printing'),
      ext: 'HTML',
      save: () =>
        download(
          'WattShift-' + planKey + '.html',
          reportHTML(study, solution, planKey, en, version),
        ),
    },
    {
      icon: FileSpreadsheet,
      label: t('逐时账本', 'Hourly ledger'),
      desc: planNames(t)[planKey] + ' · 24 h',
      ext: 'CSV',
      save: () => download('WattShift-' + planKey + '.csv', ledgerCSV(study, plan)),
    },
    {
      icon: FileJson,
      label: t('保存实验条件', 'Study inputs'),
      desc: t('可重新导入，包含任务与电池参数', 'Re-open this experiment with the same settings'),
      ext: 'JSON',
      save: () => download('WattShift-study.json', json(studyFile(study))),
    },
    {
      icon: FileText,
      label: t('完整计算结果', 'Full results'),
      desc: t('四种方案与开工扫描，支持 Python 复算', 'All four plans and start scans for Python'),
      ext: 'JSON',
      save: () => download('WattShift-result.json', resultJSON(study, solution) + '\n'),
    },
    {
      icon: FileSpreadsheet,
      label: t('开工时刻扫描', 'Conditional start scan'),
      desc: t('固定一项，重新优化其余任务与电池', 'Re-optimize all other starts and storage'),
      ext: 'CSV',
      save: () => download('WattShift-starts.csv', scanCSV(study, solution)),
    },
    {
      icon: FileSpreadsheet,
      label: t('逐时输入模板', 'Hourly input template'),
      desc: t('基础负荷、光伏、电价与购电碳强度', 'Base load, PV, tariff and grid factor'),
      ext: 'CSV',
      save: () => download('WattShift-inputs.csv', inputsCSV(study)),
    },
  ]
  return (
    <Modal title={t('导出实验', 'Export study')} close={close} t={t}>
      <div className="modal-body opt-list">
        {p.warning && <div className="note">{p.warning}</div>}
        {isHosted('wattshift') &&
          (['replay', 'scope'] as const).map((peer) => (
            <button
              className="download-row"
              disabled={sending}
              key={peer}
              onClick={() => sendPlan(peer)}
            >
              <Link2 />
              <span>
                <b>
                  {sending
                    ? t('连接中…', 'Connecting…')
                    : peer === 'scope'
                      ? t('发送到 FeederScope', 'Send to FeederScope')
                      : t('发送到 PackReplay', 'Send to PackReplay')}
                </b>
                <small>
                  {t(
                    '实验输入与联合计划，隐去任务名和编号',
                    'Inputs and joint plan with anonymous job labels',
                  )}
                </small>
              </span>
              <span className="badge">24 h</span>
              <ArrowUpRight />
            </button>
          ))}
        {message && (
          <p className="note" role="status">
            {message}
          </p>
        )}
        {options.map(({ label, desc, icon: Icon, ext, save }) => (
          <button
            key={label}
            className="download-row"
            data-testid="file-export"
            onClick={() => {
              save()
              close()
            }}
          >
            <Icon />
            <span>
              <b>{label}</b>
              <small>{desc}</small>
            </span>
            <span className="badge">{ext}</span>
            <FileDown />
          </button>
        ))}
        <button className="text exchange-btn" onClick={() => open('sync')}>
          <ArrowLeftRight /> EnergyStorageLab <ArrowUpRight />
        </button>
      </div>
    </Modal>
  )
}
function Review({ s, t }: { s: Study; t: T }) {
  const b = s.scenario.battery
  const sum = (k: 'pv' | 'load') => s.scenario.hours.reduce((v, row) => v + row[k], 0)
  return (
    <div className="review">
      <dl>
        <div>
          <dt>{t('基础负荷 / 光伏', 'Base load / PV')}</dt>
          <dd>
            {fmt(sum('load'))} / {fmt(sum('pv'))} kWh
          </dd>
        </div>
        <div>
          <dt>{t('电池容量 / 功率', 'Capacity / Power')}</dt>
          <dd>
            {b.capacity} kWh / {b.power} kW
          </dd>
        </div>
        <div>
          <dt>{t('往返效率 · SOC', 'Round trip · SOC')}</dt>
          <dd>
            {short(100 * b.efficiency)}% · {short(100 * b.minSoc)}–{short(100 * b.maxSoc)}%
          </dd>
        </div>
        <div>
          <dt>{t('调度目标', 'Objective')}</dt>
          <dd>{objectives(t)[s.objective]}</dd>
        </div>
        <div>
          <dt>{t('任务数 / 总电量', 'Jobs / Energy')}</dt>
          <dd>
            {s.jobs.length} / {short(work(s))} kWh
          </dd>
        </div>
      </dl>
      {s.jobs.map((job) => (
        <div className="review-job" key={job.id}>
          <b>{jobTitle(job, t)}</b>
          <span>
            {job.fixed != null
              ? range(job.fixed, job.duration)
              : range(job.earliest, job.deadline - job.earliest)}{' '}
            · {job.power} kW × {job.duration} h
          </span>
        </div>
      ))}
    </div>
  )
}
export function ImportLimits({
  t,
  caps,
  rows,
  active,
  clear,
}: {
  t: T
  caps: number[]
  rows?: Row[]
  active?: boolean
  clear?: () => void
}) {
  const lo = Math.min(...caps),
    hi = Math.max(...caps)
  const violated = rows?.filter((r, i) => r.grid > caps[i] + 1e-8).length ?? 0
  return (
    <div className="import-limits" data-testid="import-caps">
      <strong>
        {t('园区净购电上限', 'Site import ceilings')} · {short(lo, 4)}
        {lo !== hi && '–' + short(hi, 4)} kW
      </strong>
      <p>
        {active === false
          ? t('当前为未限额对照，超限 ', 'Unconstrained comparison. Hours over the limit · ') +
            violated +
            t(' 小时。', '.')
          : active
            ? t('当前联合计划已满足 24 个上限。', 'The joint plan meets all 24 ceilings.')
            : t('确认后按 24 个上限重新求解。', 'Confirm to solve against all 24 ceilings.')}{' '}
        {t(
          '仅联合优化执行限额，另三组为未限额对照。上限按园区表计有功功率计算。请在 FeederScope 复核新计划，电池中断后需再次复核。',
          'Only joint optimization enforces the caps. The three comparisons are unconstrained. These limits apply at the site meter. Recheck the new plan and any battery cutoffs in FeederScope.',
        )}
      </p>
      <details>
        <summary>
          {t('逐时上限', 'Hourly limits')}
          {rows && t('与本方案购电量', ' and imports')} · kW
        </summary>
        <div>
          {caps.map((cap, h) => (
            <span key={h} title={String(cap)}>
              {String(h).padStart(2, '0')}:00　{short(cap, 4)}
              {rows && ' / ' + short(rows[h].grid, 4)}
            </span>
          ))}
        </div>
      </details>
      {clear && (
        <button type="button" className="text" onClick={clear}>
          {t('解除限额并重算', 'Remove limits and solve')}
        </button>
      )}
    </div>
  )
}
export function Imports(p: EditProps & { incoming: Dataset | null }) {
  const { incoming, t, study, close, fail, commit } = p
  const [dataset, set] = useState<Dataset | null>(incoming)
  useEffect(() => {
    if (incoming) set(incoming)
  }, [incoming])
  const [preserve, keep] = useState(false)
  const [pasting, paste] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const [reading, load] = useState(false)
  function parse(str: string, asCsv: boolean) {
    set(null)
    fail('')
    keep(false)
    try {
      set(asCsv ? parseCSV(str, study, t) : parseJSON(str, t))
    } catch (e) {
      fail(userMessage(e, t))
    }
  }
  async function choose(f?: File) {
    if (!f) return
    const csv = /\.(csv|tsv|txt)$/i.test(f.name)
    if (f.size > (csv ? csvLimit : jsonLimit))
      return fail(
        t(
          '文件过大。CSV 上限 1 MiB，JSON 上限 8 MiB。',
          'Too large. CSV limit 1 MiB, JSON limit 8 MiB.',
        ),
      )
    load(true)
    try {
      parse(await f.text(), csv)
    } catch {
      fail(t('无法读取文件。', 'Cannot read this file.'))
    } finally {
      load(false)
    }
  }
  const lab = dataset?.source === 'lab'
  const source = dataset?.source
  const next = dataset
    ? preserve && lab
      ? { ...study, scenario: dataset.study.scenario }
      : dataset.study
    : null
  const removesLimits = !!(next && study.importCaps && !next.importCaps)
  return (
    <Modal
      title={
        next
          ? lab
            ? t('预览 EnergyStorageLab 场景', 'Review EnergyStorageLab profile')
            : dataset?.sender === 'scope' || (next.importCaps && !dataset?.sender)
              ? t('预览 FeederScope 调度条件', 'Review FeederScope inputs')
              : next.packReplay || incoming?.source === 'native'
                ? t('预览 PackReplay 调度条件', 'Review PackReplay inputs')
                : t('预览数据', 'Review inputs')
          : t('导入实验', 'Import study')
      }
      close={close}
      t={t}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (next) commit(next, lab ? 'lab' : 'custom')
        }}
      >
        <div className="modal-body">
          {!next ? (
            <>
              <input
                type="file"
                accept=".json,.csv,.tsv,.txt"
                aria-label={t('选择文件', 'Select file')}
                ref={file}
                hidden
                onChange={(e) => {
                  void choose(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                disabled={reading}
                className="dropzone"
                onClick={() => file.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  void choose(e.dataTransfer.files[0])
                }}
              >
                <Upload />
                <b>
                  {reading
                    ? t('读取中…', 'Reading…')
                    : t('点击选择或拖入文件', 'Choose or drop a file')}
                </b>
                <span>WattShift JSON · EnergyStorageLab v1 · CSV</span>
              </button>
              <div className="section-label">
                <button type="button" className="text" onClick={() => paste(!pasting)}>
                  <ClipboardPaste />
                  {t('粘贴数据', 'Paste data')}
                </button>
                <button
                  type="button"
                  className="text"
                  onClick={() => download('WattShift-inputs.csv', inputsCSV(study))}
                >
                  <FileDown />
                  {t('下载 CSV 模板', 'CSV template')}
                </button>
              </div>
              {pasting && (
                <>
                  <textarea
                    ref={area}
                    aria-label={t('粘贴 JSON 或逐时表格', 'Paste JSON or hourly data')}
                    rows={5}
                    placeholder="hour,load_kw,pv_kw,price,kg_co2e_per_kwh"
                  />
                  <button
                    type="button"
                    className="outline"
                    onClick={() => {
                      const val = area.current?.value.trim() ?? ''
                      parse(val, !val.startsWith('{'))
                    }}
                  >
                    {t('预览', 'Preview')}
                  </button>
                </>
              )}
              <p className="hint">
                {t(
                  'CSV 每行代表一小时，共 24 行。四列模板沿用现有碳强度，第五列可单独指定。数据只在当前浏览器处理。',
                  'CSV has 24 hourly rows. Four columns reuse the current grid factors. A fifth supplies your own. Files stay in this browser.',
                )}
              </p>
            </>
          ) : (
            <>
              <p className="hint">
                {lab
                  ? t(
                      '确认前不会替换已有数据。实验室倍率已计入基础曲线。',
                      'Nothing changes until you confirm. Profile multipliers have already been applied.',
                    )
                  : t(
                      '确认后用这些输入重新计算，不沿用文件中旧的计算结果。',
                      'After confirmation, all plans are recomputed from these inputs.',
                    )}
              </p>
              {lab && (
                <label className="checkline">
                  <input
                    type="checkbox"
                    checked={preserve}
                    onChange={(e) => keep(e.target.checked)}
                  />
                  {t(
                    '仅更新基础曲线和电池，保留当前任务与碳参数',
                    'Update only base profiles and battery. Keep current jobs and grid factors.',
                  )}
                </label>
              )}
              {removesLimits && (
                <p className="note">
                  {t(
                    '这份输入没有园区净购电上限。确认应用将解除当前 24 个上限，可用“撤销”恢复原实验和上限。',
                    'This input has no site import ceilings. Applying it removes the current 24 limits. Undo restores the study and its limits.',
                  )}
                </p>
              )}
              <Review s={next} t={t} />
              {next.importCaps && <ImportLimits caps={next.importCaps} t={t} />}
              {next.packReplay && (
                <p className="note">
                  {next.packReplay.pack.inferred &&
                    t(
                      '串并联数从额定容量推算，未提供直流效率。',
                      'Topology inferred from nameplate capacity. DC efficiency is unknown. ',
                    )}
                  {t('原单组 SOC 范围', 'Original group SOC')} {short(100 * next.packReplay.minSoc)}
                  %–{short(100 * next.packReplay.maxSoc)}%{' · '}
                  {t('本次调度上限', 'Dispatch ceiling')}{' '}
                  {short(100 * next.scenario.battery.maxSoc)}%{t('。', '. ')}
                  {t(
                    '重排后通过“导出实验”把联合计划发回 PackReplay。',
                    'Use Export to return the new joint plan to PackReplay.',
                  )}
                </p>
              )}
              {source === 'csv' && (
                <div className="note csv-preview">
                  <b>{t('核对首行 00:00', 'Check the first row · 00:00')}</b>
                  <div>
                    {t('基础负荷 ', 'Base ')}
                    {next.scenario.hours[0].load} kW · {t('光伏 ', 'PV ')}
                    {next.scenario.hours[0].pv} kW
                  </div>
                  <div>
                    {t('电价 ', 'Price ')}
                    {next.scenario.hours[0].price} ¥/kWh · {t('碳强度 ', 'Grid factor ')}
                    {next.intensity[0]} kg CO₂e/kWh
                  </div>
                  <small>
                    {t(
                      '请检查是否错列。数字不加千分位，小数用点。',
                      'Check the column mapping. Use a decimal point and no thousands separators.',
                    )}
                  </small>
                </div>
              )}
              {lab && (
                <p className="note">
                  {preserve
                    ? t(
                        '请确认基础负荷未包含现有任务，避免回放数据重复计入。',
                        'Make sure replay loads do not already include your existing jobs.',
                      )
                    : t(
                        '按一个连续任务重新优化。原文件没有碳强度，使用教学假设，以成本为目标。',
                        'Re-optimize one continuous job for cost. The lab has no grid factors, so synthetic values are used.',
                      )}
                </p>
              )}
              {source === 'csv' && (
                <p className="note">
                  {dataset?.inferred
                    ? t(
                        '使用当前碳强度。保留任务、目标和电池设置。',
                        'Keeping current factors, jobs, objective and battery.',
                      )
                    : t(
                        '已读入碳强度。保留当前任务、目标和电池。',
                        'Read supplied grid factors. Keeping current jobs, objective and battery.',
                      )}
                </p>
              )}
            </>
          )}
        </div>
        <ActionBar
          p={p}
          disabled={!next}
          label={
            removesLimits
              ? t('应用并解除限额', 'Apply without limits')
              : t('确认应用', 'Apply profile')
          }
          extra={
            next && !incoming ? (
              <button
                type="button"
                className="text"
                onClick={() => {
                  set(null)
                  fail('')
                }}
              >
                <FolderOpen />
                {t('重选', 'Choose again')}
              </button>
            ) : undefined
          }
        />
      </form>
    </Modal>
  )
}

export function Sync(p: EditProps & { warning?: string }) {
  const { t, study, plan, close, open, focus, planKey } = p
  const [mode, setMode] = useState<Transfer>('replay')
  const [i, select] = useState(Math.min(focus, study.jobs.length - 1))
  const [sending, pending] = useState(false),
    [notice, status] = useState(''),
    [issue, error] = useState('')
  let value: ReturnType<typeof labProfile> | undefined
  let problem = ''
  try {
    value = labProfile(study, i, mode, plan.starts, t, plan.simulation.strategy !== 'baseline')
  } catch (e) {
    problem = userMessage(e, t)
  }
  const direct = window.location.origin === 'https://7iinny.github.io'
  async function send() {
    if (!value || sending) return
    pending(true)
    status('')
    error('')
    try {
      await sendProfile('lab', value)
      status(
        t(
          '已送至新页面预览，请在 EnergyStorageLab 确认应用。',
          'Ready in the new tab. Confirm in EnergyStorageLab to apply.',
        ),
      )
    } catch (e) {
      error(openError(e, t))
    } finally {
      pending(false)
    }
  }
  const replay = mode === 'replay'
  const noStorage = plan.simulation.strategy === 'baseline'
  return (
    <Modal title={t('与 EnergyStorageLab 互通', 'Connect EnergyStorageLab')} close={close} t={t}>
      <div className="modal-body">
        {p.warning && <div className="note">{p.warning}</div>}
        <div className="segments full">
          <button
            aria-pressed={replay}
            onClick={() => {
              setMode('replay')
              error('')
              status('')
            }}
          >
            {t('复算整组排程', 'Replay all starts')}
          </button>
          <button
            aria-pressed={!replay}
            onClick={() => {
              setMode('single')
              error('')
              status('')
            }}
          >
            {t('只发一项任务', 'One job only')}
          </button>
        </div>
        <label className="field">
          {t('在实验室中展示的任务', 'Job shown in the lab')}
          <span className="input-box">
            <select
              value={i}
              onChange={(e) => {
                select(+e.target.value)
                status('')
                error('')
              }}
            >
              {study.jobs.map((j, k) => (
                <option value={k} key={j.id}>
                  {jobTitle(j, t)} · {range(plan.starts[k], j.duration)}
                </option>
              ))}
            </select>
          </span>
        </label>
        <p>
          {replay
            ? t(
                '保留所选任务并固定其开工时间，将其余任务按当前排程计入基础负荷。两边的任务用电总量不变。',
                'The selected job is fixed. Other scheduled jobs are folded into base demand, preserving total energy.',
              )
            : t(
                '仅发送基础负荷、光伏、电价、电池及所选任务的窗口和功率。省略其他任务。',
                'Send the base profile, solar, tariffs, battery and the selected job window and power. Other jobs are excluded.',
              )}
        </p>
        <div className="note">
          {t('当前方案', 'Current plan')} · {planNames(t)[planKey]}
          <br />
          {replay && noStorage
            ? t('请对照无储能方案。', 'Compare without storage.')
            : t(
                '对方按成本重算，排放优先或综合目标的结果可能不同。',
                'The lab re-optimizes for cost. Emissions or blended results may differ.',
              )}{' '}
          {t('不传任务名称与碳参数。', 'Names and grid factors stay here.')}
          {study.importCaps &&
            t(' 实验室不执行净购电上限。', ' The lab does not enforce import ceilings.')}
        </div>
        {!direct && (
          <p className="hint">
            {t(
              '本地模式请下载 JSON，在实验室的“编辑数据”中导入。',
              'Download JSON here, then import it via Edit data in the lab.',
            )}
          </p>
        )}
        {(problem || issue) && (
          <p role="alert" className="error">
            {problem || issue}
          </p>
        )}
        {notice && (
          <p role="status" className="success">
            {notice}
          </p>
        )}
        <div className="section-label">
          <button className="text" onClick={() => open('input')}>
            <ArrowLeftRight />
            {t('导入实验室文件', 'Import lab JSON')}
          </button>
          <a className="text" href={labURL} target="_blank" rel="noreferrer">
            {t('打开实验室', 'Open lab')}
            <ArrowUpRight />
          </a>
        </div>
      </div>
      <div className="action-area">
        <div className="modal-foot">
          <button
            disabled={!value}
            className={direct ? 'outline' : 'primary'}
            onClick={() => download('EnergyStorageLab-' + mode + '.json', json(value))}
          >
            <FileDown />
            {t('下载 JSON', 'Download JSON')}
          </button>
          {direct && (
            <button className="primary send-lab" disabled={!value || sending} onClick={send}>
              <Link2 />
              {sending ? t('连接中…', 'Connecting…') : t('发送到实验室', 'Send to lab')}
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}

export function SmallError({ t, error, close }: { t: T; error: string; close: () => void }) {
  return (
    <div className="toast" role="status">
      <span>{error}</span>
      <button className="icon" aria-label={t('关闭', 'Close')} onClick={close}>
        <X />
      </button>
    </div>
  )
}
