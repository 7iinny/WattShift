# 光伏预测偏差与开工承诺 · PV forecast error and job commitments

**如果光伏比预测少 20%，已经答应的开工时间会多花多少钱？** 先写下预测，再检查电费、排放和峰值是否同向变化。默认用 [Studio](../examples/studio.json) 和成本目标。

**If PV generation falls 20% short of forecast, what does it cost to keep promised starts?** Predict the result, then check whether cost, emissions and peak imports move together.

## 只改变光伏 · Change PV alone

1. 用原预测求解一次，保存 `solve(study).plans.joint.starts`。 / Solve the original forecast once and save the joint starts.
2. 把**原始**逐时光伏功率乘以倍率 `factor`。0.8 表示原预测的 80%。每个倍率都从原始曲线出发。 / Scale each original PV value independently for each experiment. A factor of 0.8 means 80% of forecast.
3. 同一条新曲线下计算两次。 / Run both cases on that same realized profile.

| 情形 / Case | 任务开工 / Job starts                                                                                              | 电池 / Battery             |
| ----------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| `committed` | 固定原联合方案的全部开工时刻 / Keep all promised starts                                                            | 按新曲线优化 / Re-optimize |
| `flexible`  | 保留原有窗口、手动锁定和并发上限，其余可重排 / Reschedule within the original windows, locks and concurrency limit | 按新曲线优化 / Re-optimize |

**承诺代价 / Commitment penalty** = `committed.score − flexible.score`。原开工向量仍然可行，所以允许重排后的最优目标值不会更差。小于[求解器数值容差](solver.md)的差额按平局处理。成本和综合目标的单位是元，排放目标是 kg CO₂e。综合目标包含碳估值。

The committed schedule remains feasible. The flexible optimum can match or improve its score. Numerical ties give zero penalty. Scores use CNY for cost and blended objectives, including the carbon adder only for blended. The carbon objective uses kg CO₂e.

## 用命令行复算 · Reproduce with Node.js

在仓库根目录用 Node.js 24+ 运行。最后的文件名可以换成另一份 WattShift 输入或完整结果。 / Run at the repository root with Node.js 24+. Replace the final filename with another [WattShift study or full result](formats.md).

```sh
node --input-type=module -e "
import { readFileSync } from 'node:fs'
import { parseJSON } from './src/core/files.ts'
import { solve } from './src/core/planner.ts'
import { factors, sensitivity } from './src/core/sensitivity.ts'
const { study } = parseJSON(readFileSync(process.argv[1], 'utf8'))
const starts = solve(study).plans.joint.starts
for (const f of factors) {
  const r = sensitivity(study, starts, f)
  console.log(f, r.pv.toFixed(1), r.committed.score.toFixed(2),
              r.flexible.score.toFixed(2), r.penalty.toFixed(2), r.flexible.starts)
}
" examples/studio.json
```

| 倍率 / Factor | 光伏 / PV (kWh) | 承诺 / Committed (CNY) | 重排 / Flexible (CNY) | 代价 / Penalty (CNY) | 重排开工 / New starts |
| ------------: | --------------: | ---------------------: | --------------------: | -------------------: | --------------------- |
|             0 |             0.0 |               2,069.78 |              2,041.18 |                28.60 | 2, 12, 21             |
|           0.5 |           607.0 |               1,566.70 |              1,546.86 |                19.84 | 2, 12, 21             |
|           0.8 |           971.2 |               1,277.53 |              1,265.85 |                11.68 | 2, 12, 21             |
|             1 |         1,214.0 |               1,091.97 |              1,091.97 |                 0.00 | 2, 11, 21             |
|           1.2 |         1,456.8 |                 953.86 |                933.24 |                20.62 | 2, 10, 21             |
|           1.5 |         1,821.0 |                 867.26 |                766.31 |               100.95 | 9, 10, 13             |

**先检验假设。** 在 0.8 倍下，推迟第二项作业 1 小时能省 11.68 元，但排放从 1,080.38 升至 1,090.67 kg CO₂e，峰值从 120 升至 157.8 kW。若比较 1,277.53 与原预测下的 1,091.97 元，光伏总量也变了，这一差额不能归因于开工承诺。

**Check the hypothesis.** At 0.8×, delaying job 2 by an hour saves CNY 11.68 but adds 10.29 kg CO₂e and 37.8 kW of peak imports. Comparing with the original forecast cost would also include the effect of lower PV generation.

## 两小时手算 · A two-hour check

一项 1 kW、1 h 的作业可在 0 点或 1 点开工。全天基础负荷为零，只有 1 点预测有 1 kW 光伏。两小时电价分别为 0.30 和 0.80 元/kWh。先停用电池，成本目标会承诺 1 点开工。

A 1 kW job runs for one hour at 00:00 or 01:00. Base load is zero. Only hour 1 has forecast PV, exactly 1 kW. The two tariffs are 0.30 and 0.80 CNY/kWh. With storage off, the forecast cost optimum starts at 01:00.

- 光伏落空时，按承诺花 0.80 元，改在 0 点开工只花 0.30 元，差额 0.50 元。 / With no PV, the committed and flexible costs are 0.80 and 0.30 CNY. The penalty is 0.50 CNY.
- 换成 1 kWh、1 kW、SOC 0–100%、往返效率 100%、零折旧的理想电池，初末为空。承诺方案可在 0 点买电充电，1 点放电。两边均花 0.30 元，开工时刻不同也能同价。 / An ideal 1 kWh, 1 kW battery with full usable capacity, no wear and zero initial and final energy can buy at hour 0 for use at hour 1. Both plans now cost 0.30 CNY.

## 使用边界 · Scope

[接口](../src/core/sensitivity.ts) 接受 0–1.5 的有限倍率。`scalePV(study, factor)` 返回独立副本，某小时超过 5,000,000 kW 时抛出 `PVLimitError`，其中 `hour` 是首个超限小时。`pv` 为弃光前的全天发电量。要复查逐时账本，对缩放后的场景调用 `evaluate(actual, candidate.starts)`。若改用任意合法开工向量作承诺，倍率为 1 时也可能有代价。

The API accepts factors from 0 to 1.5. Scaling returns a detached study. Above 5,000,000 kW of hourly PV, the error code is `pv-limit`. Total PV is measured before curtailment. Rebuild either ledger by evaluating its starts on the scaled study. A user-chosen commitment can incur a penalty even at 1×.

两个方案都提前知道变化后的**全天**曲线。倍率保持光伏出力形状不变，未考虑预测随时间更新、实时控制或情景概率。不能把各行代价直接当作预期损失。

Both cases know the entire realized day in advance. Uniform scaling preserves the shape of the PV profile. This comparison models neither real-time control nor stochastic optimization. The rows carry no probabilities and give no expected loss.
