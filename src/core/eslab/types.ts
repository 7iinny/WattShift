/** One local day, hourly intervals. All powers are AC-side kW, energy in kWh, prices in CNY/kWh. */
export interface Hour {
  load: number
  pv: number
  price: number
}
export interface Battery {
  capacity: number
  power: number
  efficiency: number
  wear: number
  minSoc: number
  maxSoc: number
}
export interface Scenario {
  hours: Hour[]
  battery: Battery
}
export type Strategy = 'baseline' | 'solar' | 'tou' | 'optimal'
export interface Row extends Hour {
  hour: number
  grid: number
  curtailed: number
  charge: number
  discharge: number
  energy: number
  soc: number
  cost: number
  loss: number
}
export interface Summary {
  bill: number
  degradation: number
  cost: number
  grid: number
  peak: number
  charge: number
  discharge: number
  loss: number
  curtailed: number
  pv: number
  load: number
  cycles: number
}
export interface Simulation {
  strategy: Strategy
  rows: Row[]
  summary: Summary
}
export interface Task {
  earliest: number
  deadline: number
  duration: number
  power: number
}
export interface ShiftResult {
  start: number
  task: Task
  simulation: Simulation
}
