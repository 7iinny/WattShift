import type { Study, Solution } from './core/types.ts'
import Solver from './solver.worker.ts?worker&inline'
import { solve } from './core/planner.ts'
import { factors, sensitivity, type Sensitivity } from './core/sensitivity.ts'

export function compute(study: Study): Promise<Solution> {
  const combinations = study.jobs.reduce(
    (n, j) => n * (j.fixed == null ? j.deadline - j.earliest - j.duration + 1 : 1),
    1,
  )
  if (combinations < 1250 || !window.Worker) return Promise.resolve().then(() => solve(study))
  // Keep large searches off the UI thread. A restricted local file can still use the main thread.
  return new Promise<Solution>((resolve, reject) => {
    let worker: Worker
    const fallback = () => {
      try {
        resolve(solve(study))
      } catch (e) {
        reject(e)
      }
    }
    try {
      worker = new Solver()
    } catch {
      fallback()
      return
    }
    const stop = () => {
      window.clearTimeout(timeout)
      worker.terminate()
    }
    const timeout = window.setTimeout(() => {
      stop()
      fallback()
    }, 20000)
    worker.onmessage = ({ data }) => {
      stop()
      if (data.solution) resolve(data.solution)
      else reject(Object.assign(new Error(data.message), { code: data.code }))
    }
    worker.onerror = (e) => {
      e.preventDefault()
      stop()
      fallback()
    }
    worker.postMessage(study)
  })
}

// Reuse a single worker for the six PV forecasts. Switching studies or leaving
// this view cancels pending work before it can update the new experiment.
export type Sample = { factor: number; point?: Sensitivity; error?: string }
export function samplePV(study: Study, starts: number[], update: (value: Sample[]) => void) {
  let worker: Worker | undefined
  let timer: number | undefined
  let cancelled = false
  const samples: Sample[] = []
  const queue = [0.8, ...factors.filter((v) => v !== 0.8)]
  try {
    worker = new Solver()
  } catch {
    /* Inline workers may be disabled by local policy. */
  }
  function stop() {
    cancelled = true
    window.clearTimeout(timer)
    worker?.terminate()
  }
  function received(value: Sample) {
    if (cancelled) return
    window.clearTimeout(timer)
    samples.push(value)
    update([...samples])
    next()
  }
  function local(factor: number) {
    worker?.terminate()
    worker = undefined
    timer = window.setTimeout(() => {
      if (cancelled) return
      try {
        received({ factor, point: sensitivity(study, starts, factor) })
      } catch (err) {
        received({ factor, error: (err as { code?: string }).code ?? 'invalid' })
      }
    }, 10)
  }
  function next() {
    const factor = queue.shift()
    if (factor === undefined) {
      stop()
      return
    }
    if (!worker) {
      local(factor)
      return
    }
    timer = window.setTimeout(() => local(factor), 20000)
    worker.onerror = (e) => {
      e.preventDefault()
      window.clearTimeout(timer)
      local(factor)
    }
    worker.onmessage = (e) => received({ factor, point: e.data.point, error: e.data.code })
    worker.postMessage({ study, starts, factor })
  }
  next()
  return stop
}
