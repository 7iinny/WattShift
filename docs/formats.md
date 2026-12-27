# 数据字典与命令行 · Files and CLI

[输入模板 / Input template](../examples/studio.json) · [求解方法 / Solver](solver.md) · [跨项目复算 / Lab exchange](interop.md) · [类型定义 / Types](../src/core/types.ts)

## 先跑一个例子 · Quick start

在仓库根目录运行，使用 Node.js 24+，无需安装依赖。每条命令只向标准输出写一种结果。
Run each command from the repository root with Node.js 24+. No package installation is needed. Each command writes one format to stdout.

```sh
node scripts/solve.mjs --help
node scripts/solve.mjs examples/studio.json --objective blended --carbon-price 260
node scripts/solve.mjs --preset park --csv --plan shift
node scripts/solve.mjs examples/campus.json --scan
node scripts/solve.mjs --preset residential --lab 1
node scripts/solve.mjs --replay 2 --plan immediate | node scripts/solve.mjs - --csv --plan immediate
```

第二条命令输出完整 JSON。查找 `solution.plans.joint`，开工应为 `[4, 11, 21]`，成本约 1,091.97 元，含碳价的目标值约 1,337.62 元。最后一条将工作室的最早可行排程通过 v1 场景传回 WattShift，保留电池闲置，输出 24 行账本。

The second command returns a full result. The joint plan starts at `[4, 11, 21]` and costs about CNY 1,091.97. Its carbon-inclusive score is about CNY 1,337.62. The final pipeline reimports the earliest Studio schedule through a v1 lab profile and prints the 24-hour ledger with storage idle.

| 参数 / Argument                            | 用法 / Behavior                                                                                                              |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `--help` 或 / or `-h`                      | 单独使用。 / Use alone.                                                                                                      |
| `file.json`、`file.csv`、`-`               | 最多一份输入。短横线只从标准输入读 JSON。 / One optional file. A dash reads JSON from stdin.                                 |
| `--preset NAME`                            | `studio`（默认 / default）、`park`、`campus`、`cluster`、`residential`。仅无输入或 CSV 时可用。 / Use with no file or a CSV. |
| `--objective KEY`、`--carbon-price NUMBER` | 覆盖输入的目标、碳价。 / Override the objective or carbon price after import.                                                |
| `--csv`、`--scan`                          | 输出逐时账本或条件最优表。 / Print the hourly ledger or the conditional start table.                                         |
| `--lab N`、`--replay N`                    | 导出第 N 项作业或整组回放，N 从 1 开始。 / Export one job or replay all jobs via job N, numbered from 1.                     |
| `--plan KEY`                               | 仅配合 `--csv` 或 `--replay`。 / Only for those two modes. Choose `immediate`, `shift`, `battery` or `joint` (default).      |

四个输出选项 `--csv`、`--scan`、`--lab`、`--replay` 互斥。省略时输出完整结果 JSON。可将标准输出以 UTF-8 保存到新文件。
Choose at most one output mode. Omit all four to receive full JSON. Save stdout as UTF-8 when writing a file.

## 原生输入 · Native study JSON

读取 UTF-8 JSON 上限 8 MiB。直接使用 [studio.json](../examples/studio.json) 的顶层对象。所有数值均须有限，数组按 0–23 点排列，每段一小时。下表为原生文件范围。网页控件和实验室交换可有更窄的限制。

The native file is a study object, up to 8 MiB in UTF-8. Supply finite numbers. Each daily array contains 24 entries in hour order, starting at midnight. The web editor and lab transfers can impose narrower limits.

包含 `importCaps` 时，原生输入顶层必须写 `"version": 2`，需 WattShift 1.2 或以上。旧版会拒绝 v2，避免漏掉限额。无上限的原生输入可省略版本或使用 v1。

Use `"version": 2` at the top level of a native input with `importCaps`. This requires WattShift 1.2 or later. Older readers reject v2 to avoid dropping the limits. Uncapped native inputs may omit the version or use v1.

| 字段 / Field                          | 数值与单位 / Values and units                                                                             |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `scenario.hours[h].load`, `.pv`       | 作业外的基础负荷、光伏出力。 / Base demand excluding jobs, PV generation. Each 0–5,000,000 kW AC.         |
| `scenario.hours[h].price`             | 购电价 / Import tariff, 0–1,000 CNY/kWh.                                                                  |
| `intensity[h]`                        | 购电排放因子 / Import factor, 0–10 kg CO₂e/kWh.                                                           |
| `scenario.battery.capacity`, `.power` | 电池容量 0–10,000 kWh，交流充放电上限 0–5,000 kW。 / Energy capacity and AC charge/discharge power limit. |
| `scenario.battery.minSoc`, `.maxSoc`  | 允许区间 / Allowed range, `0 ≤ minSoc ≤ maxSoc ≤ 1`.                                                      |
| `scenario.battery.efficiency`         | 往返效率 / Round-trip fraction, `1e-8 ≤ efficiency ≤ 1`. 网页 90% 对应 / Enter 90% as `0.9`.              |
| `scenario.battery.wear`               | 按交流放电量计折旧 / Wear per AC kWh discharged, 0–1,000 CNY/kWh.                                         |
| `objective`                           | `cost` 成本 / cost, `carbon` 购电排放 / grid emissions, `blended` 含碳价成本 / carbon-inclusive cost.     |
| `carbonPrice`                         | 碳价 / 0–1,000,000 CNY per **tonne** CO₂e. 仅影响综合目标。 / Affects only `blended`.                     |
| `parallel`                            | 同时运行的作业上限 / Concurrent job limit, integer 1–4.                                                   |
| `importCaps`                          | 可选，0–23 点的 24 个园区表计购电上限，单位 kW，范围 0–10⁹。 / Optional 24 site import ceilings, kW, from 0 to 10⁹. |
| `jobs`                                | 按输入顺序排列的 1–4 项作业 / 1–4 jobs in input order.                                                    |

每个作业含以下字段。 / Each job has these fields.

- `id` 去首尾空白后非空且唯一，最多 96 个 UTF-16 码元。`name` 为非空白的 1–40 个 Unicode 码点。 / Unique, nonblank trimmed ID, up to 96 UTF-16 units. The display name needs 1–40 Unicode code points and cannot be blank. Avoid control characters.
- `power` 为恒定功率 / Constant power, `0 < power ≤ 1,000,000` kW.
- `earliest`, `deadline`, `duration` 均为整点或整数小时，满足 `0 ≤ earliest < earliest + duration ≤ deadline ≤ 24`。 / Whole hours. Finishing at the deadline is allowed.
- `fixed` 可省略或填 `null`。固定开工时须为 `earliest` 至 `deadline − duration` 的整数，含两端。 / Optional integer in the legal start range. Omit or use `null` for flexibility. `0` locks midnight.

停用储能时把容量或功率设为 0，效率仍须有效。 / Set capacity or power to 0 to disable storage. Efficiency must remain in range.

## 逐时输入 · Profile CSV

UTF-8，上限 1 MiB。表头可选，数据必须恰好有 24 行。推荐保留下面的五列表头。 / Up to 1 MiB in UTF-8, with exactly 24 data rows. The header is optional. Prefer the five-column form.

```text
hour,load_kw,pv_kw,price,kg_co2e_per_kwh
```

- 各列对应小时、基础负荷、光伏、电价、排放因子，范围同原生 JSON。 / Columns follow hour, base load, PV, tariff and import factor, with the same units and limits as JSON.
- 小时依次为 0–23，可用 `8`、`08`、`8:00`、`08:00`、`8:00:00` 或 `08:00:00`。全表从半角逗号、全角逗号、分号、制表符中选一种分隔符。小数用点，不加千分位。 / Use hours 0–23 in order. Choose a single delimiter throughout. Commas (ordinary or full-width), semicolons and tabs are supported. Hour stamps may include zero minutes and seconds. Use a decimal point and omit thousands separators.
- 去掉最后一列得到 `hour,load_kw,pv_kw,price` 时，网页沿用当前排放因子，CLI 沿用预设值。作业与电池同样沿用原设置。 / Four columns retain current factors in the browser and preset factors in the CLI. Jobs and battery settings are retained for either layout.
- 四列表头还接受 / Other four-column headers include `hour,load,pv,price` and `小时,负荷,光伏,电价`. 中文表头也可用 `小时,基础负荷,光伏,购电价`，两种均可追加第五列 `碳强度`。

## 结果与复算 · Results and replay

**完整 JSON / Full JSON**　顶层含 `version`、`study`、`solution`。仅当 `study.importCaps` 存在时使用 v2，其余为 v1。重新导入时按 `study` 计算，忽略旧答案和无关字段。 / Full results use v2 exactly when `study.importCaps` is present and v1 otherwise. Reimporting solves the study again. Old outputs and unrelated fields are discarded.

| `solution` 字段 / Field    | 含义 / Meaning                                                                                                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `combinations`, `feasible` | 全部组合数和经过并行及限额筛选后的联合可行数 / Total placements and joint placements after concurrency and import-cap checks. |
| `plans`                    | `immediate` 最早可行 / earliest, `shift` 仅移时 / timing only, `battery` 仅储能 / storage only, `joint` 联合 / both.                                                       |
| `byStart[i][h]`            | 作业下标从 0 起。固定该项后其他决策重新优化，不可行填 `null`。 / Best remaining decisions with job index i fixed at hour h. Zero-based index. Infeasible entries are null. |
| `frontier`                 | 当前目标所选调度中的成本和排放非支配点。 / Nondominated money–emissions pairs among dispatches for this objective.                                                         |

每个方案含开工向量 `starts`、成本 `cost`（元）、排放 `emissions`（kg CO₂e）、购电峰值 `peak`（kW）、目标值 `score`。条件表和前沿使用这五项摘要。完整方案另有 `jobLoad`（逐时作业合计 kW）和 `simulation`。

Each plan includes a start vector, daily cost in CNY, emissions in kg CO₂e, peak imports in kW and a score. The conditional table and frontier use those five fields. Full plans add hourly job load in kW and a simulation.

- `score` 的单位随目标变化。 / Scores use CNY for `cost` and `blended`, kg CO₂e for `carbon`. The blended score equals `cost + carbonPrice × emissions / 1000`.
- `simulation.strategy` 区分电池闲置与优化。 / `baseline` means idle and `optimal` means dispatched.
- 使用 `importCaps` 时，`importCapsApplied` 只在联合方案为 `true`，三个对照均为 `false`。无上限时省略。 / In a limited study, only the joint plan sets `importCapsApplied` to true. The three comparisons set it to false. Unlimited studies omit the flag.
- `simulation.rows` 含 24 行。`load` 已含作业，`energy` 和 `soc` 为时段末值。 / The 24 hourly records include jobs in demand. Energy and SOC are end-of-interval values.
- `simulation.summary` 将 `grid`、`charge`、`discharge`、`loss`、`curtailed`、`pv` 和 `load` 汇总为全天电量（kWh）。 / These are daily kWh. `bill`, `degradation` and `cost` are the bill, wear and total in CNY. `peak` is in kW. `cycles` counts equivalent full discharges relative to nameplate capacity.

### 逐时账本 · Hourly ledger (`--csv`)

第 N 项作业按输入顺序从 1 编号。交流侧功率乘 1 h 得到每段电量。 / Job N is numbered from 1 in input order. Multiply each AC power value by one hour for interval energy.

| CSV 字段 / Columns                                              | 含义 / Meaning                                                                                                                                           |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hour`, `base_kw`, `job_N_kw`, `jobs_kw`, `load_kw`             | 小时、基础、各作业、作业合计、总负荷 / Hour, base, each job, sum of jobs and total demand.                                                               |
| `pv_kw`, `grid_kw`, `charge_kw`, `discharge_kw`, `curtailed_kw` | 光伏、购电、充电、放电、弃光 / PV, grid imports, charge, discharge and curtailed PV.                                                                     |
| `energy_end_kwh`, `soc_end_fraction`, `loss_kwh`                | 时段末电池电量与 SOC，本段转换损耗。零容量时 SOC 用 0 占位。 / End energy and SOC fraction, interval losses. Zero capacity uses 0 as an SOC placeholder. |
| `price_cny_kwh`, `kg_co2e_per_kwh`, `grid_kg_co2e`              | 购电价、排放因子、本段排放 / Import tariff, import factor and interval grid emissions.                                                                   |
| `bill_cny`, `wear_cny`, `cost_cny`                              | 电费、折旧、两者之和 / Bill, wear and their sum. All exclude carbon pricing.                                                                             |
| `site_import_cap_kw`, `import_cap_applied` | 仅含上限的实验附加两列，给出园区净购电上限与是否施加限制（1 或 0）。 / Only limited studies append the site cap and a flag indicating enforcement (1 or 0). |

### 条件最优表 · Conditional starts (`--scan`)

每项作业 24 行。`job_number` 从 1 起。`start_hour` 和 `end_hour` 给出起止小时，超过 24 的结束小时留空。若 `feasible=0`，结果列留空。`feasible=1` 时，`cost_cny`、`kg_co2e`、`peak_kw`、`score` 和所有 `job_N_start` 描述同一个完整方案。

Each job has 24 rows. Job numbers start at 1. End hours beyond 24 are blank. An infeasible start leaves the result columns blank. A feasible row carries one complete start vector and its daily totals. Zero is a valid result.

两种输出 CSV 只用于分析。导入逐时曲线请使用上文的四列或五列模板。 / Both output CSVs are for analysis. Use the four- or five-column input template to import profiles.

## 实验室交换与报错 · Lab profiles and errors

EnergyStorageLab v1 需要 `version`、`lab`、`task` 和 `strategy`。导入时计入负荷和光伏倍率，以单任务、并行上限 1、合成排放因子、成本目标和 260 元/t 碳价起步。 / Import applies the load and PV scale factors. The lab's strategy is required. WattShift starts with one job, a concurrency limit of 1, synthetic grid factors, the cost objective and CNY 260/t.

实验室单任务功率为 1–5,000 整数 kW，原始逐时功率上限 1,000,000 kW，倍率最高 3。电池容量和功率为整数，SOC、效率、折旧分别按 0.01、0.001、0.01 步进，效率 0.5–1，折旧最高 5 元/kWh。 / Lab jobs use integer kW from 1 to 5,000. Raw hourly powers allow up to 1,000,000 kW with scales up to 3. Battery capacity and power are integers. SOC, efficiency and wear steps are 0.01, 0.001 and 0.01. Efficiency must be 0.5–1 and wear at most CNY 5/kWh.

**整组回放保留负荷与开工时刻。** 排放因子、碳价和电池动作不会一同转移。见[交换示例](interop.md)。 / Replay preserves demand and start times. The lab recomputes storage without carbon factors or pricing. See the [exchange examples](interop.md).

命令成功退出码为 0。错误退出码为 2，说明写到标准错误。检查 CSV 报错行、任务窗口和并行上限。可行组合超过 24,000 时缩窄窗口或固定部分开工时刻。 / Success exits with 0. Errors use stderr and exit 2. Check the reported CSV line, job windows and concurrency limit. Above 24,000 feasible placements, narrow a window or lock a start.
