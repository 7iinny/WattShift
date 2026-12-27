# 联合调度怎么算 · How the planner works

WattShift 枚举作业的整点开工时刻，对每组可行排程求解一次连续储能调度。所有方案完成相同的作业。可以自己核对两个问题，哪些开工组合可行，以及给定组合下电池为什么在这些时段充放电。

WattShift checks every feasible set of whole-hour job starts. A continuous storage optimizer then chooses the battery actions for that placement. All plans complete the same work. [English summary](#english-summary)

## 先复算一遍

在仓库根目录用 Node.js 24 或更高版本运行，无需安装依赖。

```sh
node --test tests/planner.test.mjs
node --input-type=module -e "import {solve} from './src/core/planner.ts'; import {preset} from './src/core/presets.ts'; const r=solve(preset('studio')); console.log(r.combinations,r.feasible,r.plans.joint.starts,r.plans.joint.cost)"
```

默认 [studio 算例](../src/core/presets.ts) 的三个作业共用电 `4 × 45 + 5 × 65 + 3 × 38 = 619 kWh`。每个作业开工后连续运行，截止时刻不占用。举例说，作业在 11 点启动，持续 4 小时，15 点结束，另一个作业可以紧接着在 15 点启动。

| 输入顺序 | 允许的开工小时（含两端） | 连续时长 | 可选数 |
| -------- | ------------------------ | -------: | -----: |
| 1        | 2–11                     |      4 h |     10 |
| 2        | 8–16                     |      5 h |      9 |
| 3        | 13–21                    |      3 h |      9 |

原始组合数为 `10 × 9 × 9 = 810`。最多同时运行两个作业，三个作业只能在 13 点或 14 点发生重叠。按作业 1、3 的开工时刻分组，取 (10, 13)、(11, 13)、(11, 14) 时，作业 2 分别有 5、6、5 种开工会造成三者重叠。故可行数是 `810 − 16 = 794`。

### 四种对照

以全天成本为目标。开工向量按输入顺序排列，下面的费用和排放各自四舍五入。

| 方案        | 开工小时    | 电池 | 成本（元） | 购电排放（kg CO₂e） |
| ----------- | ----------- | ---- | ---------: | ------------------: |
| `immediate` | [2, 8, 13]  | 闲置 |   1,318.27 |              950.95 |
| `shift`     | [2, 11, 21] | 闲置 |   1,263.53 |              963.43 |
| `battery`   | [2, 8, 13]  | 优化 |   1,117.13 |              986.91 |
| `joint`     | [2, 11, 21] | 优化 |   1,091.97 |            1,006.82 |

`immediate` 和 `battery` 使用**字典序最早的可行组合**。先让第一个作业尽早开工，同时保证其余作业仍有合法安排，再依次确定下一个作业。另两组允许作业移时，分别在电池闲置和参与优化时最小化所选目标。切换目标会重新求解。

## 目标和计量边界

每段 1 小时。令 g 为购电功率，d 为交流放电功率，p 为购电单价，w 为每放出 1 kWh 的折旧，f 为每购入 1 kWh 的排放因子，λ 为碳价（元/t CO₂e）。时间乘积把 kW 换成 kWh。

```text
cost      = Σ (p g + w d) × 1 h        [CNY]
emissions = Σ f g × 1 h                [kg CO₂e]
blended   = cost + λ × emissions / 1000 [CNY]
```

[目标转换](../src/core/dispatch.ts)利用三者的线性关系。把以下两项传入同一个连续调度器，求解后按原始电价和折旧逐时重新记账。

| 目标      | 优化时的购电权重 q | 优化时的放电权重 v | `score` 单位 |
| --------- | ------------------ | ------------------ | ------------ |
| `cost`    | p                  | w                  | 元           |
| `carbon`  | f                  | 0                  | kg CO₂e      |
| `blended` | p + λ f / 1000     | w                  | 元           |

例如碳价 260 元/t、排放因子 0.5 kg/kWh 时，综合目标每购入 1 kWh 加计 0.13 元。三种目标下 `cost` 都只含电费与折旧。电池损耗引起的额外购电已计入排放，放电时无需再计。峰值记录最大购电功率，不设限、不额外收费。

## 给定开工时刻，怎样求出储能动作

作业功率逐时叠加到基础负荷。光伏先供负荷，余光可以充电或弃掉。系统不能向电网倒送，电池放电不能超过当时的剩余负荷。记 c 为交流充电功率，r 为往返效率，η = √r，E 为电池侧电量。

```text
PV + g + d = 基础负荷 + 作业负荷 + c + 弃光
E(t + 1) = E(t) + (η c − d / η) × 1 h
E(0) = E(24) = 容量 × minSoc
容量 × minSoc ≤ E(t) ≤ 容量 × maxSoc
```

用可向交流侧放出的剩余电量 `x = η × (E − E(0))` 描述状态。每步变化 `u = (r c − d) × 1 h`。正值只充电，负值只放电。零容量、零功率或上下限相同时电池闲置。零容量时用 0 表示 SOC。

设 Fₜ(x) 是前 t 小时末库存为 x 的最低累计目标，Gₜ(u) 是下一小时动作的目标增量。初始仅有 F₀(0) = 0 可行。

```text
Fₜ₊₁(y) = min { Fₜ(x) + Gₜ(u) | x + u = y }
0 ≤ y ≤ η × 容量 × (maxSoc − minSoc)
```

把 G 的斜率统一乘 r 后，从放电到充电依次为 `r(q − v)`、余光充电时的 0 和购电充电时的 q。剩余负荷和余光不会同时为正，因此第一、二段不会共存。q、v 非负且 r ≤ 1，故实际出现的斜率递增或持平。每段长度由剩余负荷、余光和功率上限决定。

[储能引擎](../src/core/eslab/engine.ts)按斜率从低到高合并两条分段线性曲线，再截取可用库存范围。如果先用了高斜率段而低斜率段还有余量，互换等长的一段即可降低目标。合并时记住动作来源，末端取 F₂₄(0) 对应的可行计划。这个方法保留连续电量，不需要指定 SOC 网格。

## 园区表计上限与必要放电

WattShift 1.2 支持 `importCaps`。设某小时需求扣除光伏后的正部为 D，余光为 S，电池功率上限为 P，园区净购电上限为 C。充电先用余光。当 D 小于 C 时，电网充电最多为 `min(P − min(P,S), C − D)`。当 D 超过 C 时，交流侧必须放出至少 `D − C` kW。这个量如果超出 P 或前一时段能达到的最大可放电库存，就淘汰该开工组合。

实现先按边际成本从低到高取足必要库存，其余库存仍只在有收益时放出。只有超出必要值的放电才可推迟到以后。必要放电与可推迟放电分开记录，避免稍后高价时段把已经履行的供电约束抵消。余下分段仍按斜率排序并用可用容量截断，保留日末回到最低 SOC 的要求。

仅联合方案、条件开工扫描和前沿执行该限制。三个未限额对照可超限。受端表计没有计算线路损耗或各组电池的实际中断，请将新计划再送回相应实验核对。

## 如何读结果

- [`validateStudy(study)`](../src/core/planner.ts) 检查输入格式与范围。一天 24 条记录、1–4 个作业、并行上限 1–4。非空作业 ID 必须唯一，名称 1–40 个 Unicode 码点且不能全为空白。
- 每个作业满足 `0 ≤ earliest < earliest + duration ≤ deadline ≤ 24`，时间均为整数小时。缺省或为 `null` 的 `fixed` 表示可移时。合法固定时刻只占一种选择，0 表示午夜。作业功率大于 0 且不超过 1,000,000 kW。
- 基础负荷和光伏各为 0–5,000,000 kW，电价与单位折旧各为 0–1,000 元/kWh。容量 0–10,000 kWh，交流功率上限 0–5,000 kW，往返效率在 `[1e-8, 1]`，SOC 上下限在 [0, 1] 且有序。每小时排放因子 0–10 kg CO₂e/kWh，碳价 0–1,000,000 元/t CO₂e。数值均须有限，网页可设更窄的教学范围。
- 往返效率下限与编辑器中的 0.000001% 对应。该数值边界防止极小的效率导致电量换算失真。停用电池可将容量或功率设为 0。详见[文件格式与命令行](formats.md)。
- `solve(study)` 以输入作业顺序枚举。某小时并行名额已满就跳过冲突的分支。`combinations` 为并行筛选前数量，`feasible` 为同时满足并行与净购电限制的排程数。第 24,001 个满足并行条件的组合触发 `limit`。并行无解触发 `parallel`，限额无解触发 `network`，输入无效触发 `invalid`。可读 `PlannerError.code` 判断原因。
- `byStart[i][h]` 表示固定第 i 个作业在 h 点开工后，**其他作业与电池重新优化**的最佳摘要。每行有 24 格。超出窗口、与固定时刻不符，或其余任务无法满足并行限制时为 `null`。不同格的最佳结果不一定能拼成同一排程。
- `evaluate(study, starts, storage = true)` 只检查和计算给定组合，允许在全搜索超限时使用。传 `false` 令电池闲置。用 `evaluate(study, candidate.starts)` 可从条件最优或前沿摘要恢复逐时账本。每行 `load` 已含作业，`jobLoad` 单列作业部分。

### 同价、近似相等与非支配点

储能引擎按边际价值决定放电。有效充电成本 a 与放电收益 b 均按 r 缩放，只有 `b − a > 8 ε max(|a|, |b|, r v)` 才新增交易。ε 是 `Number.EPSILON`。等价时优先推迟已有放电，再用余光，最后从电网充电。

作业按字典序枚举。记 B 为当前最佳分数，A 为新分数，D 为购电功率不同的时段，M 为该时段两方案的负荷和充电功率四者中最大值。仅在下式成立时替换当前方案。第二项用于处理负荷与光伏相减得到的极小舍入残差。

```text
B − A > 32 ε B + 4 ε Σ(t ∈ D) qₜ Mₜ × 1 h
```

`frontier` 收集**每个可行开工组合在当前目标下对应的一组电池动作**。按未舍入的成本升序、排放升序排列，只保留排放严格低于先前最低值的点。同一成本和排放组合保留字典序最早者。这里没有枚举同一开工组合下所有可能的连续电池动作，切换目标会改变候选集合。

这解释了为什么成本最优解可能不在前沿。默认算例的 [2, 11, 21] 和 [4, 11, 21] 成本都为 1,091.97 元。前者开工较早，后者排放从 1,006.82 降至 991.52 kg CO₂e，因此后者进入前沿。展示值独立舍入，比较和差额使用原值。

## English summary

The [file and CLI guide](formats.md) lists inputs and units. Round-trip efficiency is a fraction from `1e-8` to 1 inclusive. Set power or capacity to zero to disable storage.

Run the commands above with Node.js 24+. The default studio has 810 placements before the concurrency check, 794 after it, and 619 kWh of job demand in every plan. Jobs use half-open intervals. The first feasible placement follows input order, with the earliest possible start for each job that still allows the rest to finish.

The four plans combine fixed or optimized timing with idle or optimized storage. The planner minimizes money including wear, imported electricity emissions in kg CO₂e, or money plus carbon priced per tonne. All ledgers use the original tariffs and wear. The battery starts and ends at its minimum SOC, never exports and uses symmetric one-way efficiency. The model assumes a known day, constant job power and no interruptions. Grid factors cover operational imports only. Peak demand is reported separately.

Optional `importCaps` limit site imports in the joint plan. Each hour reserves the discharge needed above the import ceiling, then prices additional actions as usual. Only discretionary discharge can be deferred. Grid charging uses the remaining import allowance after serving net demand. If no placement meets all ceilings the planner reports `network`. The three comparison plans remain unconstrained.

`solve` finds the best plan under each feasible job start, reoptimizing the other jobs. A null entry indicates an impossible placement. Search stops with a `limit` error above 24,000 concurrency-compatible placements before battery optimization. `evaluate` checks just one start vector. Tied scores keep the earliest vector. The cost–emissions frontier includes nondominated points among the selected objective's dispatches only. A tied cost winner can have higher emissions than another placement at the same cost. The [tests](../tests/planner.test.mjs) check ledgers, boundaries and conditional optima against a small independent discrete model.
