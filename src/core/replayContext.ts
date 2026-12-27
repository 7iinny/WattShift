/** Small shared file in PackReplay and WattShift. Only whitelisted pack fields may travel. */
export interface Pack {
  series: number
  parallel: number
  capacityKWh: number
  /** Ah of one parallel group, i.e. the rating of the series string. */
  capacityAh: number
  /** DC reference only. Never multiply it into WattShift's AC efficiency. */
  roundTripEfficiency: number
  /** A diagram inferred from an energy rating has no measured DC efficiency. */
  inferred?: true
}

export interface ReplayContext {
  version: 1
  pack: Pack
  groups: { capacityAh: number; initialSoc: number }[]
  /** Original group window, independent of the revised grid-side limit. */
  minSoc: number
  maxSoc: number
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('需要有效的电池包记录。')
  return value as Record<string, unknown>
}

function bounded(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

export function parsePack(value: unknown): Pack {
  const raw = record(value)
  const { series, parallel, capacityKWh, capacityAh, roundTripEfficiency } = raw
  if (
    !bounded(series, 1, 400) ||
    !Number.isInteger(series) ||
    !bounded(parallel, 1, 2000) ||
    !Number.isInteger(parallel)
  )
    throw Error('请核对串并联数量，串数为 1–400，并数为 1–2000。')
  if (
    !bounded(capacityAh, parallel - 1e-8, 5 * parallel + 1e-8) ||
    !bounded(capacityKWh, 0.0036 - 1e-12, 14400 + 1e-8) ||
    Math.abs((capacityAh * series * 3.6) / 1000 - capacityKWh) > 1e-9 ||
    (raw.referenceV !== undefined &&
      !bounded(raw.referenceV, series * 3.6 - 1e-9, series * 3.6 + 1e-9)) ||
    (raw.referenceCellV !== undefined && raw.referenceCellV !== 3.6) ||
    !bounded(roundTripEfficiency, Number.MIN_VALUE, 1) ||
    (raw.inferred !== undefined && (raw.inferred !== true || roundTripEfficiency !== 1))
  )
    throw Error('请核对电池包容量、直流效率与 3.6 V 单体参考电压。')
  const pack: Pack = { series, parallel, capacityKWh, capacityAh, roundTripEfficiency }
  if (raw.inferred === true) pack.inferred = true
  return pack
}

export function parseContext(
  value: unknown,
  battery: { capacity: number; minSoc: number; maxSoc: number },
): ReplayContext {
  const { version, pack: input, groups: entries, minSoc, maxSoc } = record(value)
  const pack = parsePack(input)
  if (
    version !== 1 ||
    !Array.isArray(entries) ||
    entries.length !== pack.series ||
    !bounded(minSoc, 0, 1) ||
    !bounded(maxSoc, minSoc, 1) ||
    Math.abs(pack.capacityKWh - battery.capacity) > 1e-9 ||
    minSoc !== battery.minSoc ||
    maxSoc < battery.maxSoc
  )
    throw Error('PackReplay 的容量、组数或单组 SOC 边界与调度条件不一致。')
  const groups = Array.from(entries, (row: unknown, index) => {
    const { capacityAh, initialSoc } = record(row)
    if (!bounded(capacityAh, 1e-6, 1e6) || !bounded(initialSoc, minSoc - 1e-12, maxSoc + 1e-12))
      throw Error('请核对第 ' + (index + 1) + ' 组的容量和初始 SOC。')
    return { capacityAh, initialSoc: Math.min(maxSoc, Math.max(minSoc, initialSoc)) }
  })
  return { version, pack, groups, minSoc, maxSoc }
}
