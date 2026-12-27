import { jobNames, type Preset } from './core/presets.ts'
import type { Job, Study, Solution, Plan, PlanKey, Objective, Candidate } from './core/types.ts'
import type { Translator } from './core/files.ts'

export type T = Translator
export type Page = 'schedule' | 'compare' | 'ledger' | 'guide' | 'solar'
export type Panel = 'input' | 'output' | 'settings' | 'job' | 'sync' | 'profile' | 'preset'
export type Model = { study: Study; solution: Solution; source: Preset | 'lab' | 'custom' }
export interface DashboardProps extends Model {
  t: T
  en: boolean
  plan: Plan
  planKey: PlanKey
  selectPlan: (k: PlanKey) => void
  hour: number
  setHour: (h: number) => void
  focus: number
  setFocus: (i: number) => void
  open: (panel: Panel, job?: number) => void
  apply: (study: Study) => void
  notify: (message: string) => void
}
export const time = (h: number) => String(h).padStart(2, '0') + ':00'
export const range = (h: number, d: number) => time(h) + '–' + time(h + d)
const formats = [0, 1, 2, 3, 4].map(
  (d) => new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }),
)
export const fmt = (v: number, d = 1) => formats[d].format(Math.abs(v) < 0.5 * 10 ** -d ? 0 : v)
export const short = (v: number, d = 2) =>
  Math.abs(v) > 0 && Math.abs(v) < 10 ** -d ? String(+v.toPrecision(4)) : String(+v.toFixed(d))
export const money = (v: number) => '¥' + fmt(v, 2)
export const sign = (v: number, d = 1) =>
  (Math.abs(v) < 0.5 * 10 ** -d ? '' : v > 0 ? '+' : '−') + fmt(Math.abs(v), d)
export const solarUse = (p: Plan) =>
  p.simulation.summary.pv === 0
    ? null
    : 100 * (1 - p.simulation.summary.curtailed / p.simulation.summary.pv)
export const work = (s: Study) => s.jobs.reduce((n, j) => n + j.duration * j.power, 0)
export const jobTitle = (job: Job, t: T) => {
  const labels = Object.hasOwn(jobNames, job.id) ? jobNames[job.id] : null
  return labels && labels[0] === job.name ? t(...labels) : job.name
}
export const sourceNames = (t: T) => ({
  studio: t('光储算力园区', 'Solar compute park'),
  park: t('工商业园区 · 单任务', 'Industrial · one job'),
  campus: t('校园微网 · 串行', 'Campus · serial'),
  cluster: t('算力中心 · 低碳', 'Cluster · low carbon'),
  residential: t('居民社区 · 单任务', 'Residential · one job'),
  lab: 'EnergyStorageLab',
  custom: t('自定义场景', 'Custom profile'),
})
export const objectives = (t: T): Record<Objective, string> => ({
  cost: t('成本优先', 'Cost'),
  carbon: t('排放优先', 'Emissions'),
  blended: t('综合权衡', 'Blended'),
})
export const planNames = (t: T): Record<PlanKey, string> => ({
  immediate: t('基准方案', 'Baseline'),
  shift: t('仅移时', 'Shift only'),
  battery: t('仅储能', 'Battery only'),
  joint: t('联合优化', 'Joint optimum'),
})
export const meaning = (t: T): Record<PlanKey, string> => ({
  immediate: t(
    '按任务顺序取最早可行排程，不使用电池。',
    'Earliest feasible starts in job order, no storage.',
  ),
  shift: t('只改变任务开工时间，不使用电池。', 'Optimize the job starts without storage.'),
  battery: t(
    '保持基准的开工时刻，优化电池充放电。',
    'Optimize storage with the baseline job starts.',
  ),
  joint: t(
    '同时优化任务开工时间与电池充放电。',
    'Optimize job starts and battery dispatch together.',
  ),
})
export const scoreText = (c: Candidate, obj: Objective) =>
  obj === 'carbon' ? fmt(c.score, 2) + ' kg' : money(c.score)
export const compareTo = (ref: number, v: number, t: T) => {
  const diff = ref - v
  return Math.abs(diff) < 0.005
    ? t('与基准相同', 'Same as baseline')
    : diff > 0
      ? t('节省 ', 'Saved ') + money(diff)
      : t('增加 ', 'Added ') + money(-diff)
}
export function userMessage(e: unknown, t: T) {
  const code = (e as { code?: string })?.code
  if (code === 'network')
    return t(
      '没有排程能满足全部净购电上限。请核对基础负荷、任务窗口、储能及线路条件。原方案已保留。',
      'No schedule meets every import ceiling. Check load, job windows, storage and feeder limits. Your previous plan is unchanged.',
    )
  if (code === 'parallel')
    return t(
      '当前并发上限下排不下所有任务。请错开固定时段、放宽窗口或提高并发上限。',
      'No feasible schedule. Adjust locked starts, widen the windows or raise the concurrency limit.',
    )
  if (code === 'limit')
    return t(
      '可行组合超过 24,000 种。请缩小任务窗口或锁定部分任务再试。',
      'More than 24,000 feasible schedules. Narrow a window or lock a start and retry.',
    )
  return e instanceof Error ? e.message : t('请核对设置。', 'Check these settings.')
}
export function download(name: string, content: string) {
  const csv = name.endsWith('.csv')
  const mime = csv
    ? 'text/csv'
    : name.endsWith('.html')
      ? 'text/html'
      : name.endsWith('.md')
        ? 'text/markdown'
        : 'application/json'
  const href = URL.createObjectURL(
    new Blob([csv ? '\uFEFF' : '', content], { type: mime + ';charset=utf-8' }),
  )
  const a = document.createElement('a')
  a.href = href
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(href), 5000)
}
export function openError(error: unknown, t: T) {
  switch ((error as Error)?.message) {
    case 'closed':
      return t(
        '对方页面已关闭。可重新发送或改用 JSON。',
        'The new tab was closed. Retry or exchange JSON files.',
      )
    case 'blocked':
      return t(
        '浏览器没有打开新标签页。请允许弹窗或下载 JSON。',
        'Pop-up blocked. Allow it or download the JSON.',
      )
    case 'timeout':
      return t('连接超时。可下载 JSON 手动导入。', 'Connection timed out. Try a JSON file.')
    default:
      return t(
        '跨页传送仅在两个正式在线站点可用。此处请下载 JSON，再在对方导入。',
        'Direct transfer needs both hosted sites. Download JSON for manual import here.',
      )
  }
}
