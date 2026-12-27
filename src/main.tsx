import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  ArrowLeftRight,
  BookOpen,
  ChartNoAxesCombined,
  ChevronDown,
  CircleDollarSign,
  Database,
  Download,
  Factory,
  Github,
  CloudSun,
  LayoutDashboard,
  Leaf,
  Moon,
  Redo2,
  RotateCcw,
  Scale,
  SlidersHorizontal,
  Sun,
  TableProperties,
  Undo2,
  Upload,
  type LucideIcon,
} from 'lucide-react'
import { version } from '../package.json'
import { receiveProfile } from './bridge.ts'
import { listen } from './packLink.ts'
import { parseData, planKeys, type Dataset } from './core/files.ts'
import { solve } from './core/planner.ts'
import { preset, presets, type Preset } from './core/presets.ts'
import type { Study, PlanKey, Objective } from './core/types.ts'
import {
  meaning,
  planNames,
  objectives,
  userMessage,
  sourceNames,
  type Model,
  type Panel,
  type Page,
  type T,
} from './common.ts'
import { Overview } from './ui/Overview.tsx'
import { Timeline } from './ui/Timeline.tsx'
import { Power } from './ui/Power.tsx'
import { Compare } from './ui/Compare.tsx'
import { Ledger } from './ui/Ledger.tsx'
import { Guide } from './ui/Guide.tsx'
import { Weather } from './ui/Weather.tsx'
import { ActionBar, JobEditor, Modal, Settings, Profiles, type EditProps } from './ui/Controls.tsx'
import { Imports, Exports, Sync, SmallError, ImportLimits } from './ui/Exchange.tsx'
import { compute } from './compute.ts'
import './style.css'
import './ui/panels.css'
import './ui/dialogs.css'
import './ui/other.css'
import './ui/weather.css'
import './ui/mobile.css'

const query = new URLSearchParams(location.search)
const github = 'https://github.com/7iinny/WattShift'
const pages: Record<Page, LucideIcon> = {
  schedule: LayoutDashboard,
  compare: ChartNoAxesCombined,
  solar: CloudSun,
  ledger: TableProperties,
  guide: BookOpen,
}
const icons: Record<Objective, LucideIcon> = {
  cost: CircleDollarSign,
  carbon: Leaf,
  blended: Scale,
}
const path = () =>
  Object.hasOwn(pages, location.hash.slice(1)) ? (location.hash.slice(1) as Page) : 'schedule'
const pref = (key: string) => {
  try {
    return localStorage.getItem('wattshift.' + key)
  } catch {
    return null
  }
}
const save = (key: string, value: string) => {
  try {
    localStorage.setItem('wattshift.' + key, value)
  } catch {
    /* Preferences are optional. */
  }
}
const defaultPreset = presets.find((k) => k === query.get('preset')) ?? 'studio'
const base = () => {
  const study = preset(defaultPreset)
  return { study, solution: solve(study), source: defaultPreset }
}
const initialPlan = planKeys.find((k) => k === query.get('plan')) ?? 'joint'
function App() {
  const [en, setEn] = useState((query.get('lang') ?? pref('language')) === 'en')
  const [dark, setDark] = useState((query.get('theme') ?? pref('theme')) === 'dark')
  const t: T = (zh, english) => (en ? english : zh)
  const [page, setPage] = useState<Page>(path)
  const [model, setModel] = useState<Model>(base)
  const back = useRef<Model[]>([]),
    forward = useRef<Model[]>([])
  const [planKey, selectPlan] = useState<PlanKey>(initialPlan)
  const [hour, setHour] = useState(17),
    [focus, setFocus] = useState(0)
  const [panel, setPanel] = useState<Panel | null>(null),
    [index, setIndex] = useState(0)
  const [incoming, setIncoming] = useState<Dataset | null>(null)
  const [replacement, setReplacement] = useState<{ key: Preset; go?: Page }>()
  const [busy, setBusy] = useState(false),
    [error, fail] = useState(''),
    [message, notify] = useState('')
  const { study, source, solution } = model
  const plan = solution.plans[planKey],
    names = sourceNames(t)
  const labels: Record<Page, string> = {
    schedule: t('调度台', 'Schedule'),
    compare: t('方案分析', 'Compare'),
    solar: t('光伏偏差', 'PV study'),
    ledger: t('逐时账本', 'Ledger'),
    guide: t('实验手册', 'Lab guide'),
  }
  const titles: Record<Page, string> = {
    ...labels,
    schedule: t('算力与储能调度', 'Compute & storage dispatch'),
  }
  function open(name: Panel, i = 0) {
    if (!busy) {
      fail('')
      notify('')
      setPanel(name)
      setIndex(i)
      setIncoming(null)
    }
  }
  function close() {
    if (!busy) {
      setPanel(null)
      setIncoming(null)
      fail('')
    }
  }
  function jump(key: Page) {
    if (path() !== key) location.hash = key
    else window.scrollTo(0, 0)
  }
  useEffect(() => {
    const update = () => {
      setPage(path())
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  useEffect(
    () =>
      receiveProfile('wattshift', (raw) => {
        try {
          const next = parseData(raw, t)
          if (next.source !== 'lab') throw Error(t('需要实验室格式。', 'Expected a lab profile.'))
          setIncoming(next)
          fail('')
          setPanel('input')
        } catch (e) {
          notify(userMessage(e, t))
        }
      }),
    [],
  )
  useEffect(
    () =>
      listen('wattshift', (from, raw) => {
        try {
          const next = parseData(raw, t)
          if (
            (from !== 'scope' && from !== 'replay') ||
            next.source !== 'native' ||
            (from === 'scope' && !next.study.importCaps)
          )
            throw Error(t('需要匹配来源的调度输入。', 'Expected matching study inputs.'))
          setIncoming({ ...next, sender: from })
          fail('')
          setPanel('input')
        } catch (error) {
          notify(userMessage(error, t))
          throw error
        }
      }),
    [],
  )
  useEffect(() => {
    document.documentElement.lang = en ? 'en' : 'zh-CN'
    document.documentElement.classList.toggle('dark', dark)
    document.title = 'WattShift · ' + titles[page]
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', dark ? '#16161e' : '#f6f7fb')
  }, [en, dark, page])
  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => notify(''), 5400)
    return () => window.clearTimeout(timer)
  }, [message])
  function restore(redo = false) {
    if (busy || panel) return
    const next = (redo ? forward : back).current.pop()
    if (!next) return
    ;(redo ? back : forward).current.push(model)
    setModel(next)
    selectPlan('joint')
    setFocus(0)
    notify('')
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (panel || busy || e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey) return
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.closest('input,textarea,select'))
      )
        return
      const k = e.key.toLowerCase()
      if (k === 'z' || k === 'y') {
        e.preventDefault()
        restore(k === 'y' || e.shiftKey)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const commit = async (next: Study, key: Model['source'] = source, destination?: Page) => {
    if (busy) return
    fail('')
    notify('')
    setBusy(true)
    try {
      // Editing the battery can detach it from the imported physical pack.
      // Keep previous history immutable and avoid exporting an obsolete window.
      const context = next.packReplay
      const b = next.scenario.battery
      if (
        context &&
        (Math.abs(context.pack.capacityKWh - b.capacity) > 1e-9 ||
          context.minSoc !== b.minSoc ||
          context.maxSoc < b.maxSoc)
      ) {
        next = { ...next }
        delete next.packReplay
      }
      const result = await compute(next)
      if (back.current.length >= 30) back.current.shift()
      back.current.push(model)
      forward.current = []
      setModel({ study: next, solution: result, source: key })
      selectPlan('joint')
      setFocus((i) => (key !== source || i >= next.jobs.length ? 0 : i))
      setIncoming(null)
      setPanel(null)
      if (destination) jump(destination)
      else if (panel === 'input') jump('schedule')
    } catch (e) {
      ;(panel ? fail : notify)(userMessage(e, t))
    } finally {
      setBusy(false)
    }
  }
  const choose = (key: Preset, go?: Page) => {
    if (study.importCaps) {
      setReplacement({ key, go })
      open('preset')
    } else void commit(preset(key), key, go)
  }
  const reset = () => choose(source === 'lab' || source === 'custom' ? 'studio' : source)
  const p: EditProps = {
    ...model,
    t,
    en,
    plan,
    planKey,
    selectPlan,
    hour,
    setHour,
    focus,
    setFocus,
    open,
    apply: (next) => commit(next),
    notify,
    close,
    commit,
    busy,
    error,
    fail,
  }
  const planLabel = planNames(t)[planKey]
  const previewWarning =
    page === 'solar'
      ? t('原始光伏预测 · ', 'Original forecast · ') +
        planLabel +
        t(
          '。当前 A / B 偏差实验单独导出。请先载入对应账本，再同步到实验室。',
          '. Export A / B from the PV panel or load a specific ledger before syncing to the lab.',
        )
      : undefined
  const resetTitle = t('恢复预设', 'Reset preset'),
    editTitle = t('编辑逐时数据', 'Edit hourly inputs')
  const syncTitle = t('与 EnergyStorageLab 互通', 'Connect EnergyStorageLab')
  const toggleTitle = dark ? t('浅色模式', 'Light mode') : t('深色模式', 'Dark mode')
  return (
    <>
      <a
        className="skip"
        href="#content"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('content')?.focus()
        }}
      >
        {t('跳至内容', 'Skip to content')}
      </a>
      <header className="mast">
        <div className="wrap top">
          <a className="brand" href="#schedule">
            <img src="./mark.svg" alt="" width="35" height="35" />
            <span>WattShift</span>
          </a>
          <nav aria-label={t('主导航', 'Main navigation')}>
            {(Object.keys(pages) as Page[]).map((k) => {
              const Icon = pages[k]
              return (
                <a key={k} href={'#' + k} aria-current={page === k ? 'page' : undefined}>
                  <Icon />
                  {labels[k]}
                </a>
              )
            })}
          </nav>
          <div className="top-actions">
            <button
              className="sync"
              data-testid="sync"
              onClick={() => open('sync')}
              title={syncTitle}
              aria-label={syncTitle}
            >
              <ArrowLeftRight />
              <span>EnergyStorageLab</span>
            </button>
            <i />
            <button
              className="icon lang"
              aria-label={en ? '中文' : 'English'}
              onClick={() => {
                setEn(!en)
                save('language', en ? 'zh' : 'en')
              }}
            >
              {en ? '中' : 'EN'}
            </button>
            <button
              className="icon"
              title={toggleTitle}
              aria-label={toggleTitle}
              onClick={() => {
                setDark(!dark)
                save('theme', dark ? 'light' : 'dark')
              }}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
            <a
              className="icon repo"
              href={github}
              title="GitHub"
              aria-label="GitHub"
              target="_blank"
              rel="noreferrer"
            >
              <Github />
            </a>
          </div>
        </div>
      </header>
      <main className="wrap" id="content" tabIndex={-1} aria-busy={busy}>
        <div className="heading">
          <div>
            <h1>{titles[page]}</h1>
            <label className="site">
              <Factory />
              {names[source]}
              <ChevronDown />
              <select
                aria-label={t('选择场景', 'Choose preset')}
                value={source}
                onChange={(e) => choose(e.target.value as Preset)}
              >
                {(source === 'lab' || source === 'custom') && (
                  <option value={source} disabled>
                    {names[source]}
                  </option>
                )}
                {presets.map((s) => (
                  <option key={s} value={s}>
                    {names[s]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="tools main-tools">
            <div className="history">
              <button
                className="icon"
                aria-label={t('撤销', 'Undo')}
                title={t('撤销', 'Undo') + ' · Ctrl Z'}
                disabled={!back.current.length || busy}
                onClick={() => restore()}
              >
                <Undo2 />
              </button>
              <button
                className="icon"
                aria-label={t('重做', 'Redo')}
                title={t('重做', 'Redo') + ' · Ctrl Y'}
                disabled={!forward.current.length || busy}
                onClick={() => restore(true)}
              >
                <Redo2 />
              </button>
              <button
                className="icon reset"
                title={resetTitle}
                aria-label={resetTitle}
                onClick={reset}
              >
                <RotateCcw />
              </button>
            </div>
            <button
              className="outline edit-data"
              title={editTitle}
              aria-label={editTitle}
              onClick={() => open('profile')}
            >
              <Database />
              <span>{t('逐时数据', 'Inputs')}</span>
            </button>
            <button className="outline" onClick={() => open('input')}>
              <Upload />
              {t('导入', 'Import')}
            </button>
            <button className="primary" onClick={() => open('output')}>
              <Download />
              {t('导出', 'Export')}
            </button>
          </div>
        </div>
        {page !== 'guide' && (
          <div className="run-bar">
            <div
              className="segments objectives"
              role="group"
              aria-label={t('优化目标', 'Objective')}
            >
              {(Object.keys(icons) as Objective[]).map((key) => {
                const Icon = icons[key]
                return (
                  <button
                    data-objective={key}
                    key={key}
                    aria-pressed={study.objective === key}
                    onClick={() => {
                      if (key !== study.objective) commit({ ...study, objective: key })
                    }}
                  >
                    <Icon />
                    {objectives(t)[key]}
                  </button>
                )
              })}
            </div>
            <div className="config-tools">
              <button className="text settings" onClick={() => open('settings')}>
                <SlidersHorizontal />
                {study.objective === 'blended'
                  ? '¥' + study.carbonPrice + ' / t CO₂e'
                  : t('调度参数', 'Parameters')}
              </button>
              {page === 'solar' ? (
                <span className="badge">{t('基于联合优化', 'Joint starts')}</span>
              ) : (
                <label className="plan-select" title={meaning(t)[planKey]}>
                  <Activity />
                  {planLabel}
                  <ChevronDown />
                  <select
                    data-testid="plan"
                    aria-label={t('当前方案', 'Displayed plan')}
                    value={planKey}
                    onChange={(e) => selectPlan(e.target.value as PlanKey)}
                  >
                    {planKeys.map((k) => (
                      <option key={k} value={k}>
                        {planNames(t)[k]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
        )}
        {study.importCaps && page !== 'guide' && (
          <ImportLimits
            t={t}
            caps={study.importCaps}
            active={page === 'solar' || planKey === 'joint'}
            rows={(page === 'solar' ? solution.plans.joint : plan).simulation.rows}
            clear={() => {
              const next = { ...study }
              delete next.importCaps
              void commit(next)
            }}
          />
        )}
        {page === 'schedule' ? (
          <>
            <Overview {...p} />
            <Timeline {...p} />
            <Power {...p} />
          </>
        ) : page === 'compare' ? (
          <Compare {...p} />
        ) : page === 'solar' ? (
          <Weather {...p} inspect={(next) => commit(next, 'custom', 'ledger')} />
        ) : page === 'ledger' ? (
          <Ledger {...p} />
        ) : (
          <Guide {...p} run={(key, dest) => choose(key, dest)} />
        )}
      </main>
      <footer className="wrap site-foot">
        <span>
          {t(
            '教学模拟 · 1 小时步长 · 仅在浏览器计算，刷新前请导出实验',
            'Hourly teaching model · local computation · export before reloading',
          )}
        </span>
        <span>
          <a href={github} target="_blank" rel="noreferrer">
            WattShift v{version}
          </a>
          <i /> <a href="#guide">{t('模型说明', 'Model notes')}</a>
          <i />
          <a href={github + '/releases/latest'} target="_blank" rel="noreferrer">
            {t('离线版', 'Offline kit')}
          </a>
        </span>
      </footer>
      {panel === 'job' ? (
        <JobEditor {...p} index={index} />
      ) : panel === 'settings' ? (
        <Settings {...p} />
      ) : panel === 'profile' ? (
        <Profiles {...p} />
      ) : panel === 'input' ? (
        <Imports {...p} incoming={incoming} />
      ) : panel === 'output' ? (
        <Exports {...p} warning={previewWarning} />
      ) : panel === 'sync' ? (
        <Sync {...p} warning={previewWarning} />
      ) : panel === 'preset' && replacement ? (
        <Modal title={t('载入预设', 'Load preset')} close={close} t={t}>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void commit(preset(replacement.key), replacement.key, replacement.go)
            }}
          >
            <div className="modal-body">
              <b>{names[replacement.key]}</b>
              <p className="note">
                {t(
                  '此预设将替换当前实验，解除全部 24 个园区净购电上限。可用“撤销”恢复原实验和上限。',
                  'This preset replaces the current study and removes all 24 site import ceilings. Undo restores the study and its limits.',
                )}
              </p>
            </div>
            <ActionBar p={p} label={t('载入并解除限额', 'Load without limits')} />
          </form>
        </Modal>
      ) : null}
      {busy && !panel ? (
        <div className="solving" role="status">
          <span>{t('正在求解…', 'Optimizing…')}</span>
        </div>
      ) : (
        message && <SmallError t={t} error={message} close={() => notify('')} />
      )}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
