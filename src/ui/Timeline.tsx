import { useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import {
  CalendarRange,
  Cpu,
  Box,
  ThermometerSun,
  Database,
  LockKeyhole,
  LockKeyholeOpen,
  Plus,
  GripVertical,
  RotateCcw,
  PencilLine,
  SlidersHorizontal,
  ChevronDown,
} from 'lucide-react'
import type { DashboardProps } from '../common.ts'
import { jobTitle, range, time, short, fmt, work } from '../common.ts'

const icons = [Cpu, Box, ThermometerSun, Database]
const cap = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
const pct = (h: number) => (h * 100) / 24 + '%'
const block = (h: number, d: number): CSSProperties => ({ left: pct(h), width: pct(d) })
type Drag = { i: number; x: number; width: number; from: number; start: number; moved: boolean }
export function Timeline({
  study,
  solution,
  plan,
  apply,
  t,
  open,
  hour,
  setHour,
  setFocus,
  notify,
}: DashboardProps) {
  const { jobs, parallel } = study
  const [drag, setDrag] = useState<Drag>()
  const ignoreClick = useRef(false)
  const [carbon, chooseCarbon] = useState(false)
  const highlights = jobs.some((j) => j.fixed != null)
  const data = carbon ? study.intensity : study.scenario.hours.map((h) => h.price)
  const unit = carbon ? 'kg/kWh' : '¥/kWh'
  const mx = Math.max(...data) || 1
  function move(i: number, start: number | null) {
    const job = jobs[i]
    if (start !== null && job.fixed == null && !solution.byStart[i][start]) {
      notify(
        study.importCaps
          ? t(
              '该时刻无法同时满足并发与购电限制，已保留原排程。',
              'This start violates concurrency or import constraints. Schedule unchanged.',
            )
          : t(
              '该时刻会超出并发上限，已保留原排程。',
              'That start exceeds the concurrency limit. Schedule unchanged.',
            ),
      )
      return
    }
    if (start !== null) setHour(start)
    setFocus(i)
    apply({ ...study, jobs: jobs.map((j, k) => (i === k ? { ...j, fixed: start } : j)) })
  }
  function pointer(e: PointerEvent<HTMLElement>, i: number) {
    if (!drag || drag.i !== i) return
    const job = jobs[i]
    const dx = e.clientX - drag.x
    const start = cap(
      drag.from + Math.round((dx * 24) / drag.width),
      job.earliest,
      job.deadline - job.duration,
    )
    if (Math.abs(dx) > 4 || drag.moved) {
      setDrag({ ...drag, start, moved: true })
      setHour(start)
    }
  }
  const release = (e: PointerEvent<HTMLButtonElement>, i: number) => {
    if (!drag || drag.i !== i) return
    if (drag.moved) {
      ignoreClick.current = true
      move(i, drag.start)
      window.setTimeout(() => {
        ignoreClick.current = false
      }, 150)
    }
    setDrag(undefined)
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId)
  }
  const scrub = (e: PointerEvent<HTMLDivElement>) => {
    if (drag || (e.pointerType === 'touch' && e.type === 'pointermove')) return
    const b = e.currentTarget.getBoundingClientRect()
    setHour(cap(Math.floor(((e.clientX - b.left) * 24) / b.width), 0, 23))
  }
  return (
    <section className="panel timeline">
      <div className="panel-title timeline-title">
        <h2>
          <CalendarRange />
          {t('任务排程', 'Job schedule')}
          <span className="badge">{jobs.length}</span>
        </h2>
        <div className="tools slim">
          {highlights && (
            <button
              className="text unlock-all"
              onClick={() =>
                apply({ ...study, jobs: jobs.map((job) => ({ ...job, fixed: null })) })
              }
            >
              <RotateCcw />
              {t('全部解锁', 'Unlock all')}
            </button>
          )}
          <button className="subtle" onClick={() => open('settings')}>
            <SlidersHorizontal />
            {t('并发上限 ', 'Max parallel ')}
            {parallel}
          </button>
          <button
            disabled={jobs.length >= 4}
            className="outline add-job"
            title={t('最多 4 项任务', 'Up to four jobs')}
            onClick={() => open('job', -1)}
          >
            <Plus />
            {t('添加任务', 'Add job')}
          </button>
        </div>
      </div>
      <div className="timeline-grid">
        <div className="tick-row lane">
          <div className="task-label">{t('任务 / 功率 · 时长', 'Job / Power · Duration')}</div>
          <div className="ticks">
            {[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => (
              <span key={h} style={{ left: pct(h) }}>
                {time(h)}
              </span>
            ))}
          </div>
          <div />
        </div>
        {jobs.map((job, i) => {
          const name = jobTitle(job, t)
          const Icon = icons[i]
          const start = drag?.i === i ? drag.start : plan.starts[i]
          const dragging = drag?.i === i && drag.moved
          const unavailable = dragging && job.fixed == null && !solution.byStart[i][start]
          const fixed = job.fixed != null
          const label = name + ' · ' + range(start, job.duration)
          return (
            <div className={'lane job-line job-' + i} key={job.id} data-job={job.id}>
              <button
                className="job-info"
                onClick={() => open('job', i)}
                title={t('编辑', 'Edit') + ' ' + name}
              >
                <span className="job-icon">
                  <Icon />
                </span>
                <span className="job-txt">
                  <b>{name}</b>
                  <small>
                    {short(job.power)} kW · {job.duration} h
                  </small>
                </span>
                <PencilLine className="edit-icon" />
              </button>
              <div
                className="track ruled"
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) scrub(e)
                }}
              >
                <div
                  className="available"
                  style={block(job.earliest, job.deadline - job.earliest)}
                  title={time(job.earliest) + '–' + time(job.deadline)}
                />
                <button
                  className={
                    'job-block' +
                    (dragging ? ' grabbing' : '') +
                    (fixed ? ' fixed' : '') +
                    (unavailable ? ' unavailable' : '')
                  }
                  aria-label={
                    label +
                    t('，点击编辑，方向键移动并锁定', ' · edit, or move and lock with arrow keys')
                  }
                  title={label + t('，点击编辑，拖动锁定开工', ' · click to edit, drag to lock')}
                  style={block(start, job.duration)}
                  data-start={start}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || !e.isPrimary) return
                    e.currentTarget.setPointerCapture(e.pointerId)
                    ignoreClick.current = false
                    setDrag({
                      i,
                      x: e.clientX,
                      width: e.currentTarget.parentElement!.getBoundingClientRect().width,
                      from: start,
                      start,
                      moved: false,
                    })
                  }}
                  onPointerMove={(e) => pointer(e, i)}
                  onPointerUp={(e) => release(e, i)}
                  onPointerCancel={() => setDrag(undefined)}
                  onClick={() => {
                    if (!ignoreClick.current) open('job', i)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                      e.preventDefault()
                      move(
                        i,
                        cap(
                          start + (e.key === 'ArrowRight' ? 1 : -1),
                          job.earliest,
                          job.deadline - job.duration,
                        ),
                      )
                    }
                    if (e.key === 'Escape') {
                      setDrag(undefined)
                    }
                  }}
                >
                  {fixed ? <LockKeyhole className="grip" /> : <GripVertical className="grip" />}
                  <span>{range(start, job.duration)}</span>
                </button>
                {dragging && (
                  <span
                    className="drag-tip"
                    style={{ left: pct(cap(start + job.duration / 2, 4, 20)) }}
                  >
                    {unavailable
                      ? study.importCaps
                        ? t('不可行', 'Infeasible')
                        : t('超出并发', 'Overlap')
                      : range(start, job.duration)}
                  </span>
                )}
              </div>
              <button
                className={'icon lock' + (fixed ? ' locked' : '')}
                title={fixed ? t('解锁开工时刻', 'Unlock start') : t('固定开工时刻', 'Lock start')}
                aria-label={(fixed ? t('解锁 ', 'Unlock ') : t('锁定 ', 'Lock ')) + name}
                aria-pressed={fixed}
                onClick={() => move(i, fixed ? null : start)}
              >
                {fixed ? <LockKeyhole /> : <LockKeyholeOpen />}
              </button>
              <span className="mini-time">{range(start, job.duration)}</span>
            </div>
          )
        })}
        <div className="lane signal-line">
          <div className="signal-head">
            <label>
              {carbon ? t('碳强度', 'Grid factor') : t('分时电价', 'Tariff')}
              <ChevronDown />
              <select
                aria-label={t('时间轴信号', 'Timeline signal')}
                value={carbon ? 'carbon' : 'price'}
                onChange={(e) => chooseCarbon(e.target.value === 'carbon')}
              >
                <option value="price">{t('分时电价', 'Tariff')}</option>
                <option value="carbon">{t('碳强度', 'Grid factor')}</option>
              </select>
            </label>
            <small>
              {short(data[hour], 4)} {unit}
            </small>
          </div>
          <div
            className={'signal ruled' + (carbon ? ' factor' : '')}
            onPointerMove={scrub}
            onPointerDown={scrub}
          >
            {data.map((v, h) => (
              <span
                key={h}
                className={h === hour ? 'now' : ''}
                title={time(h) + ' · ' + v + ' ' + unit}
              >
                <i
                  style={{
                    height: Math.max(2, (v / mx) * 100) + '%',
                    opacity: h === hour ? 1 : 0.3 + (v / mx) * 0.42,
                  }}
                />
              </span>
            ))}
            <input
              aria-label={t('查看时刻', 'Inspect hour')}
              type="range"
              min={0}
              max={23}
              step={1}
              value={hour}
              aria-valuetext={time(hour) + ' · ' + data[hour] + ' ' + unit}
              onChange={(e) => setHour(+e.target.value)}
            />
          </div>
          <small className="signal-hour">{time(hour)}</small>
        </div>
      </div>
      <div className="timeline-foot">
        <div className="legend">
          <span>
            <i className="sample-window" />
            {t('可运行窗口', 'Allowed window')}
          </span>
          <span>
            <i className="sample-job" />
            {t('执行时段', 'Running')}
          </span>
          <span className="drag-help">
            <GripVertical />
            {t('拖动锁定开工，点击编辑', 'Drag to lock · click to edit')}
          </span>
        </div>
        <span>
          {t('总任务电量 ', 'Job energy ')}
          <b>{short(work(study))} kWh</b>
          <i />
          {t('可行排程 ', 'Feasible ')}
          <b>{fmt(solution.feasible, 0)}</b> / {fmt(solution.combinations, 0)}
        </span>
      </div>
    </section>
  )
}
