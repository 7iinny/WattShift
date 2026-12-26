import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode, FormEvent } from 'react'
import {
  ArrowRight,
  ChevronDown,
  CopyPlus,
  FileDown,
  LockKeyhole,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react'
import { defaultBattery, syntheticFactors } from '../core/presets.ts'
import { inputsCSV } from '../core/files.ts'
import {
  time,
  short,
  jobTitle,
  download,
  type T,
  type DashboardProps,
  type Model,
} from '../common.ts'
import type { Study, Job } from '../core/types.ts'

export interface EditProps extends DashboardProps {
  close: () => void
  commit: (s: Study, source?: Model['source']) => void
  busy: boolean
  error: string
  fail: (message: string) => void
}

export function Modal({
  title,
  close,
  t,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  t: T
  children: ReactNode
  wide?: boolean
}) {
  const self = useRef<HTMLDialogElement>(null),
    id = useId()
  useEffect(() => {
    const el = self.current!
    const previous = document.activeElement
    el.showModal()
    return () => {
      el.close()
      if (previous instanceof HTMLElement && previous.isConnected && !previous.matches(':disabled'))
        previous.focus({ preventScroll: true })
      else {
        const jobs = document.querySelectorAll<HTMLButtonElement>('.job-info')
        const next = jobs[jobs.length - 1] ?? document.querySelector<HTMLElement>('#content')
        next?.focus()
      }
    }
  }, [])
  return (
    <dialog
      ref={self}
      className={wide ? 'wide' : ''}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === self.current) close()
      }}
    >
      <div className="modal-wrap">
        <header className="modal-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon" aria-label={t('关闭', 'Close')} onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export function ActionBar({
  p,
  extra,
  label,
  disabled = false,
}: {
  p: EditProps
  extra?: ReactNode
  label?: string
  disabled?: boolean
}) {
  const { t, busy, close, error } = p
  return (
    <div className="action-area">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <footer className="modal-foot">
        <div className="extra">{extra}</div>
        <button type="button" className="outline" onClick={close}>
          {t('取消', 'Cancel')}
        </button>
        <button type="submit" className="primary apply" disabled={busy || disabled}>
          {busy ? t('计算中…', 'Solving…') : (label ?? t('应用并重排', 'Apply & solve'))}{' '}
          <ArrowRight />
        </button>
      </footer>
    </div>
  )
}
type FieldProps = {
  label: string
  name: string
  value: number
  unit?: string
  min?: number
  max?: number
  step?: number | 'any'
  onChange?: (x: number) => void
}
export function NumberField({
  label,
  name,
  value,
  unit,
  min = 0,
  max,
  step = 1,
  onChange,
}: FieldProps) {
  return (
    <label className="field">
      {label}
      <span className={'input-box' + (unit ? ' has-unit' : '')}>
        <input
          name={name}
          type="number"
          step={step}
          min={min}
          max={max}
          required
          defaultValue={value}
          onChange={(e) => onChange?.(Number(e.target.value))}
          aria-label={label}
        />
        {unit && <span>{unit}</span>}
      </span>
    </label>
  )
}
function num(data: FormData, key: string) {
  return Number(data.get(key))
}
function TimeField({
  label,
  name,
  from,
  to,
  value,
}: {
  label: string
  name: string
  from: number
  to: number
  value: number
}) {
  return (
    <label className="field">
      {label}
      <span className="input-box choose">
        <select aria-label={label} name={name} defaultValue={value}>
          {Array.from({ length: to - from + 1 }, (_, i) => i + from).map((h) => (
            <option value={h} key={h}>
              {time(h)}
            </option>
          ))}
        </select>
        <ChevronDown />
      </span>
    </label>
  )
}

export function JobEditor(p: EditProps & { index: number }) {
  const { study, index, commit, t, fail, plan, close } = p
  const jobs = study.jobs,
    original = jobs[index],
    editing = !!original
  const newId = Array.from({ length: 6 }, (_, i) => 'job-' + (i + 1)).find(
    (id) => !jobs.some((j) => j.id === id),
  )!
  const job: Job = original ?? {
    id: newId,
    name: t('计算任务 ', 'Compute job ') + (jobs.length + 1),
    earliest: 8,
    deadline: 18,
    duration: 2,
    power: 30,
  }
  const [fixed, lock] = useState(job.fixed != null)
  const [watts, setW] = useState(job.power),
    [duration, setD] = useState(job.duration)
  const [remove, ask] = useState(false)
  const displayed = jobTitle(job, t)
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const name = String(f.get('name')).trim()
    const next: Job = {
      id: job.id,
      name: name === displayed ? job.name : name,
      earliest: num(f, 'earliest'),
      deadline: num(f, 'deadline'),
      duration: num(f, 'duration'),
      power: num(f, 'power'),
      fixed: fixed ? num(f, 'fixed') : null,
    }
    if (!name || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(name))
      return fail(t('请输入有效的任务名。', 'Enter a valid job name.'))
    if (next.earliest + next.duration > next.deadline)
      return fail(
        t(
          '连续运行时长超出任务窗口，请调整截止时间。',
          'The run does not fit in this window. Extend the deadline.',
        ),
      )
    if (
      next.fixed != null &&
      (next.fixed < next.earliest || next.fixed + next.duration > next.deadline)
    )
      return fail(
        t(
          '固定时刻必须能在窗口内完成任务。',
          'The locked start must fit the full run in this window.',
        ),
      )
    commit({
      ...study,
      jobs: editing ? jobs.map((j, i) => (i === index ? next : j)) : [...jobs, next],
    })
  }
  return (
    <Modal
      title={editing ? t('编辑任务', 'Edit job') : t('添加任务', 'Add job')}
      close={close}
      t={t}
    >
      <form onSubmit={save}>
        <div className="modal-body">
          <label className="field">
            {t('任务名称', 'Job name')}
            <span className="input-box">
              <input name="name" defaultValue={displayed} required maxLength={40} />
            </span>
          </label>
          <div className="form-grid">
            <TimeField
              label={t('最早开工', 'Earliest start')}
              name="earliest"
              from={0}
              to={23}
              value={job.earliest}
            />
            <TimeField
              label={t('交付截止', 'Deadline')}
              name="deadline"
              from={1}
              to={24}
              value={job.deadline}
            />
            <NumberField
              label={t('连续时长', 'Duration')}
              name="duration"
              unit="h"
              min={1}
              max={24}
              value={job.duration}
              onChange={setD}
            />
            <NumberField
              label={t('运行功率', 'Power')}
              name="power"
              unit="kW"
              min={0.000001}
              step="any"
              max={1e6}
              value={job.power}
              onChange={setW}
            />
          </div>
          <label className="checkline">
            <input type="checkbox" checked={fixed} onChange={(e) => lock(e.target.checked)} />
            <LockKeyhole />
            {t('锁定开工时刻', 'Lock start time')}
          </label>
          {fixed && (
            <TimeField
              label={t('固定开工', 'Locked start')}
              name="fixed"
              from={0}
              to={23}
              value={job.fixed ?? plan.starts[index] ?? job.earliest}
            />
          )}
          <p className="note">
            {t('任务电量', 'Job energy')}{' '}
            <b>
              {Number.isFinite(watts * duration) && duration > 0 && watts > 0
                ? short(watts * duration)
                : '—'}{' '}
              kWh
            </b>{' '}
            ·{' '}
            {t(
              '任务按整点启动，一旦开始就连续运行。',
              'Runs start on the hour without interruption.',
            )}
          </p>
          {remove && (
            <div className="confirm-line">
              <span>{t('移除这项任务？', 'Remove this job?')}</span>
              <button
                className="text danger"
                type="button"
                onClick={() => commit({ ...study, jobs: jobs.filter((_, i) => i !== index) })}
              >
                {t('确认移除', 'Remove job')}
              </button>
            </div>
          )}
        </div>
        <ActionBar
          p={p}
          extra={
            editing && (
              <>
                {jobs.length > 1 && (
                  <button
                    className="icon danger"
                    aria-label={t('移除任务', 'Remove job')}
                    type="button"
                    onClick={() => ask(!remove)}
                  >
                    <Trash2 />
                  </button>
                )}
                {jobs.length < 4 && (
                  <button
                    type="button"
                    className="icon"
                    title={t('复制原任务', 'Duplicate saved job')}
                    aria-label={t('复制原任务', 'Duplicate saved job')}
                    onClick={() =>
                      commit({
                        ...study,
                        jobs: [
                          ...jobs,
                          {
                            ...job,
                            name: [...displayed].slice(0, 33).join('') + t(' 副本', ' copy'),
                            fixed: null,
                            id: newId,
                          },
                        ],
                      })
                    }
                  >
                    <CopyPlus />
                  </button>
                )}
              </>
            )
          }
        />
      </form>
    </Modal>
  )
}

export function Settings(p: EditProps) {
  const { t, close, study, commit, fail } = p
  const [reset, setReset] = useState(0)
  const b = reset ? defaultBattery : study.scenario.battery
  const percent = (x: number) => +(x * 100).toFixed(9)
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const battery = {
      capacity: num(f, 'capacity'),
      power: num(f, 'power'),
      efficiency: num(f, 'efficiency') / 100,
      wear: num(f, 'wear'),
      minSoc: num(f, 'minSoc') / 100,
      maxSoc: num(f, 'maxSoc') / 100,
    }
    if (battery.minSoc > battery.maxSoc)
      return fail(t('最低 SOC 不能高于最高 SOC。', 'Minimum SOC exceeds maximum SOC.'))
    commit({
      ...study,
      scenario: { ...study.scenario, battery },
      parallel: num(f, 'parallel'),
      carbonPrice: num(f, 'carbonPrice'),
    })
  }
  return (
    <Modal title={t('调度与储能参数', 'Dispatch & storage')} close={close} t={t}>
      <form onSubmit={save}>
        <div className="modal-body">
          <div className="form-grid">
            <NumberField
              label={t('同时运行任务上限', 'Max parallel jobs')}
              name="parallel"
              min={1}
              max={4}
              value={study.parallel}
            />
            <NumberField
              label={t('假设碳价', 'Carbon price')}
              name="carbonPrice"
              step="any"
              unit="¥/t CO₂e"
              max={1e6}
              value={study.carbonPrice}
            />
          </div>
          <p className="hint">
            {t(
              '碳价仅用于综合权衡。界面显示的全天成本始终只含购电费和放电折旧。',
              'Only the blended objective uses this price. Daily cost includes electricity and wear only.',
            )}
          </p>
          <div className="section-label">
            <h3>{t('储能系统', 'Battery')}</h3>
            <button type="button" className="text" onClick={() => setReset((n) => n + 1)}>
              <RotateCcw />
              {t('重置电池', 'Reset battery')}
            </button>
          </div>
          <div className="form-grid" key={reset}>
            <NumberField
              label={t('额定容量', 'Capacity')}
              name="capacity"
              unit="kWh"
              max={10000}
              step="any"
              value={b.capacity}
            />
            <NumberField
              label={t('充放电功率上限', 'Power limit')}
              name="power"
              unit="kW"
              max={5000}
              step="any"
              value={b.power}
            />
            <NumberField
              label={t('最低 SOC', 'Min SOC')}
              name="minSoc"
              unit="%"
              max={100}
              step="any"
              value={percent(b.minSoc)}
            />
            <NumberField
              label={t('最高 SOC', 'Max SOC')}
              name="maxSoc"
              unit="%"
              max={100}
              step="any"
              value={percent(b.maxSoc)}
            />
            <NumberField
              label={t('往返效率', 'Round-trip efficiency')}
              name="efficiency"
              unit="%"
              min={0.000001}
              max={100}
              step="any"
              value={percent(b.efficiency)}
            />
            <NumberField
              label={t('放电折旧', 'Discharge wear')}
              name="wear"
              unit="¥/kWh"
              max={1000}
              step="any"
              value={b.wear}
            />
          </div>
          <p className="note">
            {t(
              '日初与日末均为最低 SOC。容量或功率为 0 时电池不参与。输入是实验假设。',
              'Start and end at minimum SOC. Zero capacity or power disables storage. All settings are model inputs.',
            )}
          </p>
        </div>
        <ActionBar p={p} />
      </form>
    </Modal>
  )
}
export function Profiles(p: EditProps) {
  const { t, study, commit, close } = p
  const [reset, resetFactor] = useState(0)
  const keys = ['load', 'pv', 'price', 'factor'] as const
  const title = [
    t('基础负荷', 'Base load'),
    t('光伏', 'PV'),
    t('购电价', 'Price'),
    t('碳强度', 'Grid factor'),
  ]
  const units = ['kW', 'kW', '¥/kWh', 'kg CO₂e/kWh']
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const hours = study.scenario.hours.map((_, i) => ({
      load: num(f, 'load' + i),
      pv: num(f, 'pv' + i),
      price: num(f, 'price' + i),
    }))
    commit(
      {
        ...study,
        scenario: { ...study.scenario, hours },
        intensity: hours.map((_, i) => num(f, 'factor' + i)),
      },
      'custom',
    )
  }
  return (
    <Modal wide title={t('编辑逐时数据', 'Hourly inputs')} t={t} close={close}>
      <form onSubmit={save}>
        <div className="modal-body">
          <p className="hint">
            {t(
              '基础负荷不含待调度任务。每行表示该整点开始的一小时。默认电价与碳强度均为合成数据。',
              'Base demand excludes jobs. Each row represents one hour starting at the given time. Default prices and factors are synthetic.',
            )}
          </p>
          <div className="section-label">
            <button type="button" className="text" onClick={() => resetFactor((n) => n + 1)}>
              <RotateCcw />
              {t('恢复示例碳强度', 'Reset factors')}
            </button>
            <button
              type="button"
              className="text"
              onClick={() => download('WattShift-inputs.csv', inputsCSV(study))}
            >
              <FileDown />
              {t('下载原表', 'Saved inputs')}
            </button>
          </div>
          <div className="data-grid">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('时刻', 'Hour')}</th>
                  {title.map((v, i) => (
                    <th key={v}>
                      {v}
                      <small>{units[i]}</small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {study.scenario.hours.map((row, i) => (
                  <tr key={i}>
                    <th scope="row">{time(i)}</th>
                    {keys.map((key, k) => (
                      <td key={key === 'factor' ? key + reset : key}>
                        <input
                          type="number"
                          aria-label={time(i) + ' ' + title[k]}
                          name={key + i}
                          min={0}
                          max={[5e6, 5e6, 1000, 10][k]}
                          step="any"
                          required
                          defaultValue={
                            key === 'factor'
                              ? (reset ? syntheticFactors : study.intensity)[i]
                              : row[key]
                          }
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <ActionBar p={p} />
      </form>
    </Modal>
  )
}
