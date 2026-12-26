# WattShift · 储能与柔性负荷课堂包 / Storage and flexible loads

**全天少买了电，排放一定更低吗？** 三个计算任务都要完成，唯一能改变的是任务时段与电池充放电。先写下预测，再用 24 小时账本检验。

**Does buying less electricity always mean lower emissions?** The same three jobs must finish. Predict the effect of changing their start times and battery dispatch, then check one day of hourly records.

## 1. 打开实验 / Start here

解压整个 ZIP，在 `WattShift` 文件夹中双击 **`WattShift.html`**，无需联网。导入 `studio.json` 可恢复默认条件。打开 **`report-zh.html`** 或 **`report-en.html`**，按 Ctrl+P 或 ⌘P，即可按 A4 纵向打印两页实验单。第一页排程与对照，第二页逐时账本。

Extract the ZIP and open **`WattShift.html`** in a browser. It runs offline. Import `studio.json` to restore Studio. Open **`report-en.html`** or **`report-zh.html`** and print in A4 portrait. Page 1 compares schedules. Page 2 lists the hourly ledger.

**10 分钟单任务预热**　选择“工商业园区 · 单任务”。对照“基准方案”和“仅移时”，两者均不使用电池。65 kW 连续运行 4 小时，任务电量都为 260 kWh。从 08:00 改到 11:00 开工，成本从 1224.31 元降到 1090.07 元。查看两组午间弃光，解释差额。

**10-minute warm-up.** Choose **Industrial · one job**. Compare **Baseline** and **Shift only**, both without storage. The 65 kW job uses 260 kWh in four hours. Starting at 11:00 instead of 08:00 reduces cost from ¥1,224.31 to ¥1,090.07. Explain the difference using midday PV spill.

**45 分钟联合调度实验**　切回“光储算力园区”。以下材料均使用这个预设。三个任务共需 **619 kWh**，并行上限为 2。三项开工时刻共有 810 种组合，其中 794 种可行。每行是一小时，交流功率的 kW 数值等于该时段电量的 kWh 数值。

**45-minute joint scheduling lab.** Return to **Solar compute park** (Studio) for the rest of this guide. All plans complete **619 kWh** of work. Up to two jobs can run together, leaving 794 of 810 schedules feasible. Each interval lasts one hour, so AC power in kW is numerically equal to the corresponding energy in kWh.

## 2. 核查账本 / Check the ledger

在 `studio-joint.csv` 找到 `hour = 17`。负荷 162 kW，光伏 27 kW，电池放电 80 kW，购电 55 kW。该小时成本为 **55 × 1.28 + 80 × 0.12 = 80 元**，购电排放为 **55 × 0.50 = 27.50 kg CO₂e**。再用 `hour = 0` 练习一次。

In `studio-joint.csv`, find `hour = 17`. Demand is 162 kW. PV supplies 27 kW, battery discharge supplies 80 kW and the grid supplies 55 kW. The cost is **55 × 1.28 + 80 × 0.12 = ¥80**, including discharge wear. Emissions are **55 × 0.50 = 27.50 kg CO₂e**. Repeat for hour 0.

| 完整结果 / Full results | 联合优化目标 / Objective | 开工整点 / Starts | 成本 / CNY | kg CO₂e | 峰值 / Peak kW |
| --- | --- | --- | ---: | ---: | ---: |
| `studio-result.json` | 成本 / Cost | 02 · 11 · 21 | 1091.97 | 1006.82 | 120 |
| `studio-carbon.json` | 排放 / Emissions | 10 · 10 · 14 | 1379.98 | 761.77 | 135 |
| `studio-blended.json` | 综合 / Blended | 04 · 11 · 21 | 1091.97 | 944.84 | 187 |

成本包含购电费与折旧，综合目标另计 260 元/t CO₂e。三个目标都没有设置购电上限。若并网点最多允许购电 150 kW，你会在表中选择哪个方案？至少引用两个时段的数据。

Costs include grid electricity and wear. The blended objective adds ¥260/t CO₂e. No objective enforces an import cap. If the site could import at most 150 kW, which of these three plans would you select? Cite at least two hours.

## 3. 自己复算 / Reproduce the numbers

可选。使用 Python 3.9+ 在解压目录运行，脚本只用标准库。每次检查四个方案共 96 行，不判断最优性。

Optional. Run in the extracted folder with Python 3.9+. The script uses the standard library and checks all 96 rows of the four plans. It checks consistency only.

```sh
python check_day.py studio-result.json --rows joint
python check_day.py studio-carbon.json
python check_day.py studio-blended.json
python compare_objectives.py studio-result.json studio-carbon.json studio-blended.json
```

请将 `compare_objectives.py` 与 `check_day.py` 保存在同一目录。最后一条命令将三组联合方案按同一碳价重算，逐列比较成本、排放和综合值。对照 `cost` 和 `blended` 两行，实际成本相同，后者少排约 61.99 kg CO₂e，购电峰值却高出 67 kW。检查范围限于给定的三份结果。

Keep `compare_objectives.py` beside `check_day.py`. The last command applies one carbon price to all three joint plans, then checks each objective column. Compare `cost` and `blended`. At the same operating cost, the latter emits about 61.99 kg CO₂e less but raises peak imports by 67 kW. These comparisons cover only the three supplied results.

已有 Jupyter 时，打开 `WattShift.ipynb`，填入 `prediction` 并选择 **Run All**。将 `result_file` 改为 `"studio-blended.json"`，再次运行。也可以把网页导出的“完整计算结果”放在笔记本旁，填入实际文件名。

With Jupyter, open `WattShift.ipynb`, enter your `prediction` and choose **Run All**. Set `result_file` to `"studio-blended.json"` and run again. To investigate your own experiment, save **Full results** beside the notebook and use that filename.

## 4. 换一组输入 / Explore another day

- `studio-inputs.csv` 含 24 行基础负荷、光伏、电价和电网排放因子。导入它会保留当前任务与电池参数。 / Import these 24 rows to change base load, PV, tariffs and grid factors while keeping the current jobs and battery.
- `studio-starts.csv` 每行固定一项任务的开工时刻，重新优化其余任务和电池。`feasible = 0` 表示该时刻无可行排程。 / Each row fixes one start and reoptimizes the other jobs and storage. A zero under `feasible` marks an impossible start.
- `studio-replay.json` 供另装的 EnergyStorageLab 导入。第一个任务锁定在 02:00，其他两项已并入基础负荷。v1 交换格式不含碳参数。 / Import this file into a separate copy of EnergyStorageLab. Job 1 is locked at 02:00. The other two loads are already included. The v1 exchange omits carbon parameters.

## 模型范围 / Scope

负荷、光伏、电价和电网因子均为合成教学数据。任务不可中断。电池日初和日末 SOC 均为 10%，往返效率为 90%。无电网反送和需量电费。排放只计购电运行排放，不能据此估算真实电网的边际排放或设备全生命周期排放。

Load, PV, tariffs and grid factors are synthetic. Jobs run continuously. The battery starts and ends at 10% SOC with 90% round-trip efficiency. There are no exports or demand charges. Operational grid emissions exclude equipment life-cycle impacts and do not estimate real marginal grid emissions.
