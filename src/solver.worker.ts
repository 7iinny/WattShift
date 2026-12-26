import { solve } from './core/planner.ts'
import { sensitivity } from './core/sensitivity.ts'
import type { Study } from './core/types.ts'

export type StressRequest = { study: Study; starts: number[]; factor: number }
self.onmessage = ({ data }: MessageEvent<Study | StressRequest>) => {
  try {
    if ('study' in data)
      self.postMessage({ point: sensitivity(data.study, data.starts, data.factor) })
    else self.postMessage({ solution: solve(data) })
  } catch (error) {
    self.postMessage({ message: (error as Error).message, code: (error as { code?: string }).code })
  }
}
