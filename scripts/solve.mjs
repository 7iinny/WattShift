#!/usr/bin/env node
// Runs directly on Node.js 24+. No npm packages required.
import { readFileSync } from 'node:fs'
import { solve } from '../src/core/planner.ts'
import {
  parseJSON,
  parseCSV,
  resultJSON,
  ledgerCSV,
  scanCSV,
  planKeys,
  labProfile,
} from '../src/core/files.ts'
import { preset, presets } from '../src/core/presets.ts'

const usage = `WattShift · 24-hour compute and battery scheduling

node scripts/solve.mjs [file.json|file.csv|-] [options]
  --preset studio|park|campus|cluster|residential   default studio
  --objective cost|carbon|blended                    override the objective
  --carbon-price NUMBER                             CNY per tonne of CO2e
  --csv                                             hourly ledger
  --scan                                            conditional start CSV
  --lab N                                           EnergyStorageLab v1 for job N (from 1)
  --replay N                                        replay all starts in the lab, job N fixed
  --plan immediate|shift|battery|joint               plan for --csv or --replay
JSON output contains version, study and solution by default. CSV input uses preset jobs and battery. Read JSON from stdin with -. See docs/formats.md.`
function run(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return usage
  const options = new Map()
  let file
  while (args.length) {
    const token = args.shift()
    if (token === '-' || !token.startsWith('-')) {
      if (file !== undefined) throw Error('Use only one input file.')
      file = token
      continue
    }
    if (options.has(token)) throw Error('Duplicate option ' + token)
    if (['--csv', '--scan'].includes(token)) options.set(token, true)
    else if (
      ['--preset', '--objective', '--carbon-price', '--plan', '--lab', '--replay'].includes(token)
    ) {
      if (!args[0] || args[0].startsWith('-')) throw Error('Supply a value for ' + token)
      options.set(token, args.shift())
    } else throw Error('Unknown option ' + token)
  }
  const modes = ['--csv', '--scan', '--lab', '--replay'].filter((k) => options.has(k))
  if (modes.length > 1) throw Error('Choose one output format.')
  const mode = modes[0]
  const key = options.get('--preset') ?? 'studio'
  const which = options.get('--plan') ?? 'joint'
  if (!presets.includes(key) || !planKeys.includes(which)) throw Error('Unknown preset or plan.')
  if (options.has('--plan') && !['--csv', '--replay'].includes(mode))
    throw Error('Use --plan with --csv or --replay.')
  let study = preset(key)
  if (file !== undefined) {
    const content = readFileSync(file === '-' ? 0 : file, 'utf8')
    if (file.toLowerCase().endsWith('.csv')) study = parseCSV(content, study).study
    else {
      if (options.has('--preset')) throw Error('Choose a preset or a JSON study.')
      study = parseJSON(content).study
    }
  }
  if (options.has('--objective')) study.objective = options.get('--objective')
  if (options.has('--carbon-price')) {
    const raw = options.get('--carbon-price')
    if (!raw.trim() || !Number.isFinite(Number(raw))) throw Error('Supply a finite carbon price.')
    study.carbonPrice = Number(raw)
  }
  const solution = solve(study)
  const plan = solution.plans[which]
  if (mode === '--csv') return ledgerCSV(study, plan)
  if (mode === '--scan') return scanCSV(study, solution)
  if (mode === '--lab' || mode === '--replay') {
    const k = Number(options.get(mode))
    if (!Number.isInteger(k) || k < 1 || k > study.jobs.length)
      throw Error('Job number outside available range.')
    return JSON.stringify(
      labProfile(
        study,
        k - 1,
        mode.slice(2) === 'lab' ? 'single' : 'replay',
        plan.starts,
        undefined,
        plan.simulation.strategy !== 'baseline',
      ),
      null,
      2,
    )
  }
  return resultJSON(study, solution)
}

try {
  process.stdout.write(run(process.argv.slice(2)) + '\n')
} catch (e) {
  console.error('WattShift · ' + e.message + '\nTry node scripts/solve.mjs --help')
  process.exitCode = 2
}
