import { useId } from 'react'
import {
  Banknote,
  Cloud,
  Gauge,
  SunMedium,
  ArrowDownRight,
  ArrowUpRight,
  Minus,
} from 'lucide-react'
import { area, line, curveLinear } from 'd3-shape'
import { fmt, money, solarUse, type DashboardProps, type T } from '../common.ts'

// The rack drawing is decorative. All numerical charts use the active dispatch.
function Rack() {
  return (
    <svg className="rack" viewBox="0 0 200 154" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="lid" x1="0" x2=".87" y1=".22" y2=".84">
          <stop stopColor="#ffffff" />
          <stop offset=".43" stopColor="#d9d5ff" />
          <stop offset="1" stopColor="#988aff" />
        </linearGradient>
        <linearGradient id="face" x1=".14" x2=".85" y1="0" y2="1">
          <stop stopColor="#9691ff" />
          <stop offset="1" stopColor="#6155ce" />
        </linearGradient>
        <linearGradient id="deck" x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="#b5b5ff" stopOpacity=".2" />
          <stop offset="1" stopColor="#faf4ff" stopOpacity=".6" />
        </linearGradient>
        <pattern id="floor" width="42" height="21" patternUnits="userSpaceOnUse">
          <path d="M0 0 42 21M0 21 42 0" stroke="#dcd5ff" strokeOpacity=".24" strokeWidth=".8" />
        </pattern>
        <g id="node">
          <path d="m0 0 37 18.5 42-21v16.5L37 35 0 16.5Z" fill="url(#face)" stroke="#c5bbff" />
          <path d="m37 18.5 42-21v16.5L37 35Z" fill="#31298b" />
          <path d="m0 0 42-21L79-2.5l-42 21Z" fill="url(#lid)" stroke="#fff" strokeOpacity=".76" />
          <path d="m3 5 30 15v9L3 14Z" fill="#372d9b" />
          <path d="m6 9 14 7" stroke="#a299ff" strokeWidth="1.3" strokeLinecap="round" />
          <path d="m6 12 10 5" stroke="#8176ed" strokeWidth="1.2" strokeLinecap="round" />
          <circle cx="26" cy="20" r="1.55" fill="#7fffea" />
          <circle cx="30" cy="22" r="1.25" fill="#fed970" />
          <path d="m41 22 34-17v5L41 27Z" fill="#262269" />
          <path d="m43 24 30-15" stroke="#817aff" strokeDasharray="1.3 1.8" strokeWidth="3.8" />
          <path d="m39 31 37-18" stroke="#6d68e9" strokeWidth="1.1" />
          <path d="M22-1 42-11 59-2 39 8Z" fill="#9b8eff" stroke="#fff" strokeWidth=".6" />
          <path d="M27-1 42-8 54-2 39 5Z" fill="#6154da" />
          <path d="M32-1 42-6 49-2 39 3Z" fill="#8874ef" />
        </g>
      </defs>
      <path d="M0 0H200V154H0Z" fill="url(#floor)" />
      <path
        d="M5 114 113 60 202 104M44 156l107-53 51 25M13 80 72 50M115 156l75-38"
        stroke="#c0b6ff"
        opacity=".65"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path d="M44 137 104 107l47 24 43-22" stroke="#84e7ff" strokeWidth="1.5" />
      <path d="m36 94 77-38 69 35v9l-76 39-70-36Z" fill="#3123a9" stroke="#9282fe" />
      <path d="m36 94 77-38 69 35-76 39Z" fill="url(#deck)" stroke="#c9bbff" />
      <path d="m106 130 76-39v9l-76 39Z" fill="#342984" />
      <path d="m113 131 23-11" stroke="#89f9fc" strokeWidth="2.3" strokeLinecap="round" />
      <g transform="translate(88 74)">
        <use href="#node" />
        <use href="#node" y="-18.5" />
        <use href="#node" y="-37" />
      </g>
      <g transform="translate(35 79) scale(.88)">
        <use href="#node" />
        <use href="#node" y="-18.5" />
      </g>
      <path
        d="m72 48-9 12 7 2-3 8 14-13-8-1 5-8Z"
        fill="#fff6ae"
        stroke="#ffdd72"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <g fill="#9cfcff">
        <circle cx="24" cy="104.5" r="2.3" />
        <circle cx="161" cy="126" r="1.9" />
        <circle cx="133" cy="16" r="1.9" />
      </g>
      <path
        d="M41 21v10m-5-5h10m130 24v11m-5.5-5.5h11"
        stroke="#efebff"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="60" cy="135" r="2" fill="#ffe47a" />
    </svg>
  )
}

export function Spark({ data }: { data: number[] }) {
  const id = useId(),
    max = Math.max(0.000000001, ...data)
  const x = (_: number, i: number) => 2 + (92 * i) / Math.max(1, data.length - 1),
    y = (v: number) => 36 - (31 * v) / max
  const path = line<number>().x(x).y(y).curve(curveLinear)(data)
  const fill = area<number>().x(x).y0(39).y1(y)(data)
  return (
    <svg className="spark" aria-hidden="true" viewBox="0 0 96 40" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".25" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
        </linearGradient>
      </defs>
      <path d={fill ?? ''} fill={'url(#' + id + ')'} />
      <path
        d={path ?? ''}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
function Delta({
  v,
  base,
  t,
  points = false,
}: {
  v: number
  base: number
  t: T
  points?: boolean
}) {
  const delta = v - base,
    change = points ? delta : base === 0 ? 0 : (100 * delta) / base
  const zero = points || base !== 0 ? Math.abs(change) < 0.05 : Math.abs(delta) < 1e-7
  const better = points ? delta > 0 : delta < 0
  const Icon = zero ? Minus : delta < 0 ? ArrowDownRight : ArrowUpRight
  return (
    <div className="delta">
      <span className={zero ? 'neutral' : better ? 'good' : 'bad'}>
        <Icon />
        {zero
          ? t('持平', 'Flat')
          : !base && !points
            ? t('新增', 'New')
            : fmt(Math.abs(change)) + (points ? t(' 个百分点', ' pp') : '%')}
      </span>
      {t('较基准', 'vs baseline')}
    </div>
  )
}
export function Overview({ plan: p, study, solution, t }: DashboardProps) {
  const base = solution.plans.immediate
  const { rows } = p.simulation
  const solar = solarUse(p),
    ref = solarUse(base)
  const saved = base.cost - p.cost
  return (
    <section className="overview" aria-label={t('全天指标', 'Daily metrics')}>
      <article
        className="hero-kpi"
        data-room={p.cost >= 1e4 || Math.abs(saved) >= 1e4 ? 'wide' : 'normal'}
      >
        <Rack />
        <h2>
          <Banknote />
          {t('全天成本', 'Daily cost')}
        </h2>
        <div className="kpi-value" title={money(p.cost)}>
          <small>¥</small>
          <span
            style={{
              maxWidth: '100%',
              fontSize: 'min(1em, ' + 157 / (fmt(p.cost, 2).length + 1) + 'cqi)',
            }}
          >
            {fmt(p.cost, 2)}
          </span>
        </div>
        <p>
          {Math.abs(saved) < 0.005 ? (
            t('与基准成本相同', 'Same cost as baseline')
          ) : (
            <>
              {saved > 0 ? t('较基准节省', 'Savings') : t('较基准增加', 'Extra cost')}{' '}
              <b>{money(Math.abs(saved))}</b>
            </>
          )}
        </p>
      </article>
      <article className="emissions">
        <h2>
          <Cloud />
          {t('购电排放', 'Grid emissions')}
        </h2>
        <div className="kpi-value" title={fmt(p.emissions, 2) + ' kg CO₂e'}>
          <span style={{ fontSize: 'min(1em, ' + 161 / fmt(p.emissions, 2).length + 'cqi)' }}>
            {fmt(p.emissions, 2)}
          </span>{' '}
          <small>kg CO₂e</small>
        </div>
        <Delta v={p.emissions} base={base.emissions} t={t} />
        <Spark data={rows.map((r) => r.grid * study.intensity[r.hour])} />
      </article>
      <article className="peak">
        <h2>
          <Gauge />
          {t('购电峰值', 'Peak imports')}
        </h2>
        <div className="kpi-value" title={fmt(p.peak, 1) + ' kW'}>
          <span style={{ fontSize: 'min(1em, ' + 161 / fmt(p.peak, 1).length + 'cqi)' }}>
            {fmt(p.peak, 1)}
          </span>{' '}
          <small>kW</small>
        </div>
        <Delta v={p.peak} base={base.peak} t={t} />
        <Spark data={rows.map((r) => r.grid)} />
      </article>
      <article className="solar">
        <h2>
          <SunMedium />
          {t('光伏利用率', 'Solar utilization')}
        </h2>
        <div className="kpi-value">
          {solar == null ? '—' : fmt(solar)} <small>{solar == null ? '' : '%'}</small>
        </div>
        {solar == null || ref == null ? (
          <p>{t('当天无光伏', 'No PV production')}</p>
        ) : (
          <Delta v={solar} base={ref} points t={t} />
        )}
        <Spark data={rows.map((r) => r.pv - r.curtailed)} />
      </article>
    </section>
  )
}
