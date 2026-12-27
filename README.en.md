# WattShift

**Will moving a compute job lower operating cost, peak imports and grid emissions at the same time?**

[Live workspace](https://7iinny.github.io/WattShift/?lang=en) · [Offline study kit](https://github.com/7iinny/WattShift/releases/latest/download/WattShift-study.zip) · [Lab guide](https://7iinny.github.io/WattShift/?lang=en#guide) · [简体中文](README.md)

Schedule continuous compute jobs alongside solar generation and battery storage. Drag a run to lock its start, audit the energy balance and reproduce the result with Python. The solver runs locally in your browser.

[![The WattShift schedule, electricity tariff, demand, PV, imports and storage state](docs/images/dashboard-en.png)](https://7iinny.github.io/WattShift/?lang=en)

## Try the default study

The three jobs use **619 kWh**. Their delivery windows allow 810 start combinations. Of those, 794 satisfy the two-job concurrency limit.

1. Open the [solar compute park](https://7iinny.github.io/WattShift/?preset=studio&lang=en). Move the 3D rendering job using the mouse or arrow keys. Check what changed at noon. Use the lock icon to release it, or undo the change.
2. [Compare four plans](https://7iinny.github.io/WattShift/?preset=studio&lang=en#compare) with identical jobs and locks. The baseline takes the earliest feasible combination in job order without storage. Enable shifting, storage or both.
3. Inspect [the ledger](https://7iinny.github.io/WattShift/?preset=studio&lang=en#ledger) at 17:00. Imports of 55 kW, PV of 27 kW and battery discharge of 80 kW meet a 162 kW load.

The cost-optimal joint plan saves **¥226.30** relative to the baseline but adds **55.87 kg CO₂e**. The following results use the same synthetic inputs in every row.

| Joint objective | Starts in job order | Operating cost (CNY) | Grid emissions (kg CO₂e) | Peak imports (kW) |
| --- | --- | ---: | ---: | ---: |
| Minimum cost | 02:00, 11:00, 21:00 | 1,091.97 | 1,006.82 | 120 |
| Minimum emissions | 10:00, 10:00, 14:00 | 1,379.98 | 761.77 | 135 |
| Blended at ¥260/t | 04:00, 11:00, 21:00 | 1,091.97 | 944.84 | 187 |

Cost ties retain the earlier start combination. Blending can find a lower-emissions schedule at the same operating cost, with a higher peak in this example. Operating cost always means purchases plus a linear discharge wear charge. The carbon adder enters only the blended objective.

## Three experiments

| Question | Reproduce it | What to check |
| --- | --- | --- |
| What is a second compute slot worth? | Set parallelism from one to two at the [campus microgrid](https://7iinny.github.io/WattShift/?lang=en&preset=campus#compare). | Feasible start combinations increase from 24 to 72. Compare joint costs directly to find savings of about ¥7.83. |
| What if solar output reaches only 80% of forecast? | Compare fixed and revised starts in the [PV study](https://7iinny.github.io/WattShift/?lang=en&preset=studio#solar). | Both cases re-optimize storage with the same full-day PV information. Rescheduling saves ¥11.68 and raises peak imports by 37.8 kW. [Assumptions](docs/sensitivity.md) |
| Why did emissions rise despite lower cost? | Recheck two hours, then separate volume and timing effects. | Use the [notebook](examples/WattShift.ipynb), [standard-library audit](examples/check_day.py) or [45-minute practical](docs/practical.md). |

Use **Export** for a two-page printable report, CSV ledger, inputs or full result JSON. The app remembers language and theme. Export before reloading to keep your data. Review job names in reports and native exports before sharing.

## Connect EnergyStorageLab

[EnergyStorageLab](https://github.com/7iinny/EnergyStorageLab) covers cells, packs, heat and microgrids. The two hosted apps can exchange profiles with the lab at v1.2.0 or later. A new tab shows a preview for explicit confirmation.

To check the joint plan against unequal battery groups, choose **Export → Send to PackReplay**. [PackReplay](https://7iinny.github.io/PackReplay/?lang=en) can return a revised dispatch ceiling for a new solve. The online exchange replaces job names and IDs with numbered labels. Use **Full results** to exchange files offline. [Three-app walkthrough](https://github.com/7iinny/PackReplay/blob/main/docs/interop.md)

- **From the lab** · Send a profile from the [single-job experiment](https://7iinny.github.io/EnergyStorageLab/#wattshift). Demand and PV multipliers apply once. The preview explains the synthetic grid factors added in WattShift.
- **To the lab** · Choose a single job in isolation, or replay the entire schedule. Replay fixes one job and folds all others into base load at the selected times. Check the lab's **WattShift** view. A no-storage replay uses shift only. Storage is re-optimized for cost, so dispatch can change for carbon and blended results.
- **Offline** · Transfer the dedicated lab JSON manually. Save a native WattShift study as well to preserve all jobs, windows and grid factors.

Start with the [industrial single job](https://7iinny.github.io/WattShift/?lang=en&preset=park). A 65 kW run lasts four hours. Both tools should place it from 11:00 to 15:00 and report a joint cost of **¥918.51**. [Interoperability tests](docs/interop.md) · [Compare two downloaded ledgers](docs/replay-check.md)

## Check the feeder

Choose **Export → Send to FeederScope** or import **Full results** JSON in [FeederScope](https://7iinny.github.io/FeederScope/). The receiving site shows a preview. Online transfers replace job labels and IDs. Local files retain them.

WattShift 1.2 accepts optional `importCaps`, one nonnegative site-meter import ceiling in kW per hour, ordered 0–23. Joint optimization limits grid charging and preserves required discharge. The feasible count, conditional start scan and frontier include only schedules meeting all limits. The other three plans remain unconstrained comparisons and may exceed them. An infeasible import leaves the current study intact. Review the hourly limits or remove them and solve again in the dashboard.

Recheck the new schedule in FeederScope and any battery cutoffs in PackReplay. The single-job EnergyStorageLab model ignores ceilings. Capped inputs, full results and replay archives use v2 and require WattShift 1.2 and PackReplay 1.1 or later. Uncapped v1 files remain compatible.

## Run and verify

[Download the standalone HTML](https://github.com/7iinny/WattShift/releases/latest/download/WattShift.html) or use the [study kit](docs/study-pack.md) with example inputs, outputs and a notebook. The CLI needs Node.js 24+ and no npm packages. The last command also uses Python 3.9+.

```sh
node scripts/solve.mjs --help
node scripts/solve.mjs examples/studio.json --objective carbon --csv
node scripts/solve.mjs --preset campus --scan
node scripts/solve.mjs examples/studio.json | python examples/check_day.py --rows joint
```

For the web app use pnpm 11. Browser tests default to Edge on Windows and Playwright Chromium elsewhere. Install Chromium with `pnpm exec playwright install chromium` if needed.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

```sh
pnpm test
pnpm build
pnpm test:e2e
pnpm test:layout
python scripts/study_pack.py
```

[Formats and CLI](docs/formats.md) · [Solver](docs/solver.md) · [Independent LP verification](verification/README.md) · [Contributing](CONTRIBUTING.md)

## Scope and credits

- A single AC bus, 24 hourly intervals, one to four uninterrupted constant-power jobs. Up to 24,000 feasible placements. No export, PV spill allowed, equal minimum SOC at the start and end of the day.
- Synthetic profiles and perfect day-ahead information. The model omits grid power flow, demand charges, thermal constraints and detailed aging. Designed for teaching, with no equipment control, investment or certified emissions use.
- Grid emissions sum imported kWh times the corresponding hourly factor. The boundary excludes embodied emissions and does not estimate a full software carbon intensity score. [SCI specification](https://sci.greensoftware.foundation/) · [Carbon awareness](https://learn.greensoftware.foundation/carbon-awareness/)
- [MIT](LICENSE). Includes the [storage engine and license](src/core/eslab) from [EnergyStorageLab v1.1.0](https://github.com/7iinny/EnergyStorageLab/tree/v1.1.0). Built with [Radix Colors](https://github.com/radix-ui/colors), [D3 Shape](https://github.com/d3/d3-shape), [Lucide](https://github.com/lucide-icons/lucide) and [IBM Plex](https://github.com/IBM/plex). [Third-party notices](https://7iinny.github.io/WattShift/NOTICE.txt)
