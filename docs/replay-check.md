# 逐时核对两份账单 / Cross-check two hourly ledgers

**10 分钟练习。** 先固定三个任务的开工时刻，再检验两个项目是否逐时算出了相同的购电、储能与成本。只需 [check_replay.py](../examples/check_replay.py) 和 Python 3.9+ 标准库。

**Ten-minute exercise.** Replay the same three starts in both tools, then check imports, battery dispatch and cost hour by hour. The checker needs Python 3.9+ and uses only the standard library.

## 1. 下载两份 CSV / Download both ledgers

1. 在 **WattShift** 选择“光储算力园区 → 成本优先 → 联合优化”。点“导出 → 逐时账本”，保存 `WattShift-joint.csv`。
2. 保持任务和参数不变，点 **EnergyStorageLab → 复算整组排程 → 下载 JSON**。保留第一项任务。其他两项会按实际开工时刻计入基础负荷。
3. 打开 **EnergyStorageLab 的 WattShift 页**。在“编辑数据 → 导入 CSV / JSON”选择 `EnergyStorageLab-replay.json`，核对预览后点“应用数据”。检查第一项任务是否固定在 02:00–06:00。
4. 确认选中“联合优化”，点“导出 → 计算结果 · CSV”保存 `eslab-wattshift-3.csv`。图表旁的 CSV 按钮会下载同一份账本，文件名为 `wattshift-3.csv`。

In **WattShift**, select **Solar compute park → Cost → Joint optimum**. Save **Export → Hourly ledger**. Keep the settings unchanged. Select **EnergyStorageLab → Replay all starts → Download JSON**, retaining the first job. The other two job loads are now part of base demand.

Open the **WattShift page in EnergyStorageLab**. Choose **Edit data → Import CSV / JSON → Apply data**. Check that job 1 is fixed at 02:00–06:00. Confirm **Joint optimum** and use **Export → Results · CSV**. The chart’s CSV button exports the same data with a shorter filename.

**常见误选。** 回放 JSON 只含场景。微网调度页不再叠加保留的任务，策略对比页只导出汇总。若核对不启用电池的“基准方案”或“仅移时”，请确认实验室选中“仅任务移时”，对应 `eslab-wattshift-1.csv`。旧版如 v1.1.0 可能需要手选。

**Common mix-ups.** The replay JSON contains inputs. The microgrid page leaves out the retained job, and the comparison page exports summaries. For **Baseline** or **Shift only**, check that the lab uses **Shift only** and exports `eslab-wattshift-1.csv`. Older builds may require manual selection.

## 2. 逐行核对 / Compare the rows

把两份原始 CSV 与 `check_replay.py` 放在同一目录，在该目录打开终端。不经电子表格另存，以免改变精度。

Place both original CSVs beside `check_replay.py` and open a terminal there. Keep the original precision by avoiding spreadsheet re-exports.

```sh
python check_replay.py WattShift-joint.csv eslab-wattshift-3.csv --hour 17
```

`--hour 17` 额外显示一个小时，始终检查全天。时段 17:00–18:00 的功率平衡是 **55 + 27 + 80 = 162 kW**，对应购电、光伏、放电和总负荷。购电费加放电折旧为 **55 × 1.28 + 80 × 0.12 = 80 元**。全天成本约 **1091.97 元**。

`--hour 17` displays one hour after checking all 24. At 17:00, imports + PV + discharge equal load, **55 + 27 + 80 = 162 kW**. Hourly cost includes the grid bill and discharge wear, **55 × 1.28 + 80 × 0.12 = ¥80**. Daily cost is about **¥1,091.97**.

| WattShift | EnergyStorageLab | 含义 / Meaning |
| --- | --- | --- |
| `load_kw`、`pv_kw` | 同名 / Same | 总负荷、光伏 / Total load, PV |
| `grid_kw`、`charge_kw`、`discharge_kw`、`curtailed_kw` | 同名 / Same | 交流侧购电、充放电、弃光 / AC imports, charge, discharge, spill |
| `price_cny_kwh` | `price` | 电价 / CNY per kWh |
| `energy_end_kwh` | `end_kwh` | 时段末电量 / Closing energy in kWh |
| `soc_end_fraction` | `end_soc_fraction` | 时段末 SOC，小数 / Closing SOC as a fraction |
| `loss_kwh`、`cost_cny` | 同名 / Same | 转换损耗、运行成本 / Loss and operating cost |

先核对 `hour` 为 0–23，再逐时比较 11 个共同量，共 **264 项**。实验室 CSV 最多保留九位小数，每项按该列单位要求绝对差 **小于 10⁻⁹**。脚本只比较总负荷，避免重复计入已折入基础负荷的任务。两份账本一致只能说明这些列相符，不能证明碳排或全局最优。

The checker verifies hours 0–23, then **264 values** across 11 shared columns. The lab exports up to nine decimal places. Each absolute difference must be **below 10⁻⁹** in that column’s units. Compare total demand to avoid double-counting jobs. A match does not verify emissions or prove optimality.

## 3. 留一个差异来解释 / Explain a mismatch

换成“算力中心 · 低碳”预设，保留排放优先的联合方案，重新下载两份 CSV。首个差异在 **00:00–01:00 的 `grid_kw`**。基础负荷同为 138 kW，WattShift 购电 138 kW，实验室另充电 80 kW，购电 218 kW。v1 回放保留开工时刻，不传碳强度和碳价。实验室按成本重新调度电池，所以两份结果可以不同。

Repeat with **Cluster · low carbon** using the emissions-first joint plan. At **00:00–01:00**, both loads are 138 kW. WattShift imports 138 kW. The lab also charges at 80 kW and imports 218 kW. The v1 replay preserves starts but omits carbon factors and carbon prices. The lab redispatches the battery for cost.

## 可选命令行复现 / Optional CLI reproduction

两个仓库并排放置，从 WattShift 根目录使用 Node.js 24+。下方命令会在当前目录写入两份 CSV。

With both checkouts side by side, use Node.js 24+ in the WattShift project root. The following commands write two CSV files there.

```sh
node scripts/solve.mjs --preset studio --plan joint --csv > ws-joint.csv
node scripts/solve.mjs --preset studio --plan joint --replay 1 | node ../EnergyStorageLab/scripts/run.mjs - --wattshift --csv > lab-joint.csv
python examples/check_replay.py ws-joint.csv lab-joint.csv --hour 17
```

核对无储能方案时，两条 WattShift 命令须使用同一 `--plan`，实验室命令加 `--strategy baseline`。退出码 `0` 表示一致，`1` 表示首个差异，`2` 表示文件或参数错误。

For plans without storage, use the same `--plan` in both WattShift commands and add `--strategy baseline` to the lab command. Exit codes are `0` for a match, `1` for the first difference and `2` for invalid input.
