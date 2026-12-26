import { useId, useLayoutEffect, useRef, useState } from 'react'
import { area, line, curveLinear, curveStepAfter } from 'd3-shape'
import {
  Activity,
  BatteryCharging,
  ChevronLeft,
  ChevronRight,
  Settings2,
  Table2,
  Zap,
} from 'lucide-react'
import { fmt, short, time, type DashboardProps, type T } from '../common.ts'

interface Curve {
  label: string
  data: number[]
  color: string
  fill?: boolean
  dash?: boolean
}
function axisMax(v: number) {
  if (v === 0) return 1
  const step = 10 ** Math.floor(Math.log10(v / 4))
  return [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * step * 4 >= v)! * step * 4
}
export function HourButtons({ hour, setHour, t }: Pick<DashboardProps, 'hour' | 'setHour' | 't'>) {
  return (
    <div className="hour-control">
      <button
        className="icon"
        aria-label={t('上一小时', 'Previous hour')}
        onClick={() => setHour((hour + 23) % 24)}
      >
        <ChevronLeft />
      </button>
      <b>{time(hour)}</b>
      <button
        className="icon"
        aria-label={t('下一小时', 'Next hour')}
        onClick={() => setHour((hour + 1) % 24)}
      >
        <ChevronRight />
      </button>
    </div>
  )
}

function Graph({
  curves,
  unit,
  hour,
  setHour,
  t,
  soc = false,
}: {
  curves: Curve[]
  unit: string
  hour: number
  setHour: (h: number) => void
  t: T
  soc?: boolean
}) {
  const id = useId(),
    box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(550)
  const [hover, show] = useState(false)
  useLayoutEffect(() => {
    const el = box.current!
    function measure() {
      setWidth(Math.max(el.clientWidth, 180))
    }
    const ob = new ResizeObserver(measure)
    measure()
    ob.observe(el)
    return () => ob.disconnect()
  }, [])
  const hi = soc ? 100 : axisMax(Math.max(...curves.flatMap((c) => c.data)))
  const l = soc ? 30 : Math.max(29, String(short(hi / 4)).length * 7.25 + 12),
    r = width - 11,
    ht = soc ? 114 : 190
  const x = (h: number) => l + ((r - l) * h) / 24,
    y = (v: number) => 9 + (ht - 32) * (1 - v / hi)
  const step = soc ? 1 : 0.5
  const X = (_: number, i: number) => x(i)
  const Y = (v: number) => y(v)
  const samples = (data: number[]) => (soc ? data : [...data, data.at(-1)!])
  const shape = soc ? curveLinear : curveStepAfter
  const cursor = x(hour + step)
  const readout = curves
    .map((c) => c.label + ' ' + short(c.data[hour + (soc ? 1 : 0)]) + ' ' + unit)
    .join(' · ')
  return (
    <div
      className={'graph' + (soc ? ' soc-graph' : '')}
      ref={box}
      onPointerLeave={() => show(false)}
      onPointerMove={(e) => {
        if (e.pointerType === 'touch') return
        const next = ((e.clientX - e.currentTarget.getBoundingClientRect().left - l) / (r - l)) * 24
        if (next < 0 || next > 24) {
          show(false)
          return
        }
        setHour(Math.max(0, Math.min(23, Math.floor(next))))
        show(true)
      }}
    >
      <svg viewBox={`0 0 ${width} ${ht}`} width="100%" height={ht} aria-hidden="true">
        <defs>
          {curves.map(({ color }, i) => (
            <linearGradient id={id + 'c' + i} key={i} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor={color} stopOpacity={soc ? 0.25 : 0.19} />
              <stop offset="1" stopColor={color} stopOpacity=".015" />
            </linearGradient>
          ))}
        </defs>
        {(soc ? [0, 50, 100] : [0, 1, 2, 3, 4].map((n) => (hi * n) / 4)).map((v) => (
          <g key={v}>
            <path
              d={`M${l} ${y(v)}H${r}`}
              className="gridline"
              strokeDasharray={v ? '3 4' : 'none'}
            />
            <text x={l - 8} y={y(v) + 4} textAnchor="end">
              {short(v, 4)}
            </text>
          </g>
        ))}
        {Array.from({ length: width > 530 ? 9 : 5 }, (_, i) => i * (width > 530 ? 3 : 6)).map(
          (h) => (
            <text
              key={h}
              x={x(h)}
              y={ht - 3}
              textAnchor={h === 24 ? 'end' : h === 0 ? 'start' : 'middle'}
            >
              {time(h)}
            </text>
          ),
        )}
        {curves.map((c, i) => (
          <g key={i}>
            {c.fill && (
              <path
                d={area<number>().x(X).y0(y(0)).y1(Y).curve(shape)(samples(c.data)) ?? ''}
                fill={'url(#' + id + 'c' + i + ')'}
              />
            )}
            <path
              d={line<number>().x(X).y(Y).curve(shape)(samples(c.data)) ?? ''}
              stroke={c.color}
              fill="none"
              strokeLinecap="round"
              strokeWidth={soc ? 2.25 : 2.4}
              strokeLinejoin="round"
              strokeDasharray={c.dash ? '5 4' : undefined}
            />
          </g>
        ))}
        <path
          d={`M${cursor} 6V${y(0)}`}
          stroke="var(--muted)"
          strokeDasharray="3 3"
          strokeOpacity=".65"
        />
        {curves.map((c, i) => (
          <circle
            key={i}
            cx={cursor}
            cy={y(c.data[hour + (soc ? 1 : 0)])}
            r="4"
            fill={c.color}
            stroke="var(--card)"
            strokeWidth="2"
          />
        ))}
      </svg>
      <input
        className="cursor"
        type="range"
        min="0"
        max="23"
        value={hour}
        style={{ left: l, width: 'calc(100% - ' + (l + 11) + 'px)' }}
        aria-label={soc ? t('荷电状态时刻', 'SOC hour') : t('功率图时刻', 'Power chart hour')}
        aria-valuetext={time(soc ? hour + 1 : hour) + ' · ' + readout}
        onChange={(e) => setHour(+e.target.value)}
        onFocus={() => show(true)}
        onBlur={() => show(false)}
        onPointerDown={() => show(true)}
      />
      {hover && (
        <div
          className="read-tip"
          style={
            cursor < width / 2
              ? { left: Math.min(cursor + 10, width - 151) }
              : { right: Math.min(width - cursor + 10, width - 151) }
          }
        >
          <b>{soc ? time(hour + 1) : time(hour) + '–' + time(hour + 1)}</b>
          {curves.map((c, i) => (
            <div key={i}>
              <i style={{ background: c.color }} />
              {c.label}
              <b>
                {short(c.data[hour + (soc ? 1 : 0)])} {unit}
              </b>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function Power({ plan, study, t, hour, setHour, open }: DashboardProps) {
  const [alt, setAlt] = useState(false)
  const rows = plan.simulation.rows
  const b = study.scenario.battery
  const item = rows[hour]
  const curves: Curve[] = alt
    ? [
        {
          label: t('充电', 'Charge'),
          data: rows.map((r) => r.charge),
          color: 'var(--secondary)',
          fill: true,
        },
        {
          label: t('放电', 'Discharge'),
          data: rows.map((r) => r.discharge),
          color: 'var(--primary)',
          fill: true,
        },
        { label: t('任务', 'Jobs'), data: plan.jobLoad, color: 'var(--orange)', dash: true },
      ]
    : [
        {
          label: t('总负荷', 'Load'),
          data: rows.map((r) => r.load),
          color: 'var(--primary)',
          fill: true,
        },
        { label: t('光伏', 'PV'), data: rows.map((r) => r.pv), color: 'var(--sun)', fill: true },
        { label: t('购电', 'Grid'), data: rows.map((r) => r.grid), color: 'var(--secondary)' },
      ]
  const idle = !item.charge && !item.discharge
  const disabled =
    b.capacity === 0 ||
    b.power === 0 ||
    b.minSoc === b.maxSoc ||
    plan.simulation.strategy === 'baseline'
  return (
    <div className="power-row">
      <section className="panel power">
        <div className="panel-title">
          <h2>
            <Activity />
            {t('功率曲线', 'Power profile')} <small>kW</small>
          </h2>
          <div className="segments tiny">
            <button aria-pressed={!alt} onClick={() => setAlt(false)}>
              {t('供需', 'Supply')}
            </button>
            <button aria-pressed={alt} onClick={() => setAlt(true)}>
              {t('充放电', 'Battery')}
            </button>
          </div>
        </div>
        <div className="power-legend">
          <div className="legend">
            {curves.map((c) => (
              <span key={c.label}>
                <i style={{ background: c.color }} />
                {c.label}
                <b>{short(c.data[hour], 1)}</b>
              </span>
            ))}
          </div>
          <HourButtons {...{ hour, setHour, t }} />
        </div>
        <Graph {...{ curves, unit: 'kW', hour, setHour, t }} />
        <div className="balance">
          <Zap />
          <span>
            {time(hour)} ·{' '}
            {t(
              '购电 + 光伏 + 放电 = 负荷 + 充电 + 弃光',
              'Grid + PV + discharge = load + charge + spill',
            )}
          </span>
          <b>{short(item.grid + item.pv + item.discharge)} kW</b>
          <a href="#ledger">
            <Table2 />
            {t('核账', 'Audit')}
          </a>
        </div>
      </section>
      <section className="panel battery-panel">
        <div className="panel-title">
          <h2>
            <BatteryCharging />
            {t('储能状态', 'Battery state')}
          </h2>
          <button className="text battery-edit" onClick={() => open('settings')}>
            <Settings2 />
            {t('储能参数', 'Battery settings')}
          </button>
        </div>
        <div className="battery-head">
          <div className="pack">
            <div className="pack-inside">
              <i style={{ width: item.soc * 100 + '%' }} />
            </div>
          </div>
          <div className="soc-current">
            <span>{time(hour + 1)} · SOC</span>
            <b>{b.capacity === 0 ? '—' : fmt(item.soc * 100) + '%'}</b>
          </div>
          <div className="charge-state">
            <b className={disabled || idle ? 'off' : ''}>
              {disabled
                ? t('未启用', 'Inactive')
                : idle
                  ? t('待机', 'Idle')
                  : item.charge
                    ? t('充电', 'Charging')
                    : t('放电', 'Discharging')}
            </b>
            <span>
              {short(item.energy)} / {short(b.capacity)} kWh
            </span>
          </div>
        </div>
        <div className="soc-area">
          {b.capacity === 0 ? (
            <div className="empty-soc">
              {t('无可用容量，SOC 不适用。', 'No capacity. SOC is undefined.')}
            </div>
          ) : (
            <Graph
              {...{ t, hour, setHour }}
              unit="%"
              soc
              curves={[
                {
                  label: 'SOC',
                  data: [b.capacity ? b.minSoc * 100 : 0, ...rows.map((r) => r.soc * 100)],
                  color: 'var(--secondary)',
                  fill: true,
                },
              ]}
            />
          )}
        </div>
        <div className="battery-facts">
          {[
            [t('全天充电', 'Charged'), plan.simulation.summary.charge],
            [t('全天放电', 'Discharged'), plan.simulation.summary.discharge],
            [t('转换损耗', 'Loss'), plan.simulation.summary.loss],
          ].map(([name, n]) => (
            <div key={name}>
              <span>{name}</span>
              <b>
                {fmt(n as number)} <small>kWh</small>
              </b>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
