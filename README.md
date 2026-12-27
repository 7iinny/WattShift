# WattShift

**把算力任务换个时间跑，运行成本、购电峰值和排放会一起下降吗？**

[在线调度台](https://7iinny.github.io/WattShift/) · [下载离线实验包](https://github.com/7iinny/WattShift/releases/latest/download/WattShift-study.zip) · [实验手册](https://7iinny.github.io/WattShift/#guide) · [English](README.en.md)

WattShift 是一个可以拖动任务、核对每小时能量账、用 Python 独立复算的储能调度实验。设定算力任务的交付窗口和并发上限，比较光伏、分时电价与电池怎样改变排程。全部计算在本机完成。

[![WattShift 调度台，含三项算力任务、分时电价、供需曲线和储能状态](docs/images/dashboard-zh.png)](https://7iinny.github.io/WattShift/)

## 先做一次实验

1. [打开光储算力园区](https://7iinny.github.io/WattShift/?preset=studio)。预测训练、三维渲染、电池热仿真一共使用 **619 kWh**。三项任务有 810 组开工组合，其中 794 组符合同时最多运行两项的要求。
2. 拖动三维渲染的任务条，或者选中后按方向键，锁定到另一个小时。查看午间剩余光伏和晚间购电如何变化。点锁图标解除约束，或用撤销回到原实验。
3. 在[方案分析](https://7iinny.github.io/WattShift/?preset=studio#compare)依次核对基准、仅移时、仅储能、联合优化。基准按任务顺序取最早可行开工，不用电池。手动锁定对四个方案都生效。
4. 打开[逐时账本](https://7iinny.github.io/WattShift/?preset=studio#ledger)，检查 17:00 的功率平衡。电网提供 55 kW，光伏提供 27 kW，电池放出 80 kW，共承担 162 kW 负荷。

在默认的合成数据下，成本优先的联合方案比基准少花 **226.30 元**，购电排放却多了 **55.87 kg CO₂e**。同一组任务采用不同目标，结果如下。

| 联合方案 | 三项开工时刻 | 运行成本（元） | 购电排放（kg CO₂e） | 购电峰值（kW） |
| --- | --- | ---: | ---: | ---: |
| 成本优先 | 02、11、21 时 | 1,091.97 | 1,006.82 | 120 |
| 排放优先 | 10、10、14 时 | 1,379.98 | 761.77 | 135 |
| 综合权衡，假设 260 元/吨 | 04、11、21 时 | 1,091.97 | 944.84 | 187 |

成本优先出现平局时保留更早的开工组合。相同运行成本下仍可能有减排空间。综合目标把购电排放按假设碳价估值，表中的运行成本始终只计购电费和放电折旧。峰值仅作观察指标。

## 三条实验路线

| 研究问题 | 操作 | 可复算的证据 |
| --- | --- | --- |
| 多一个并发名额值多少钱？ | [校园微网](https://7iinny.github.io/WattShift/?preset=campus#compare)把上限从 1 调为 2 | 可行组合从 24 增到 72。直接比较两轮联合成本，约少 7.83 元。 |
| 实际光伏只有预测的 80% 怎么办？ | [光伏偏差](https://7iinny.github.io/WattShift/?preset=studio#solar)比较保留开工与允许重排 | 两边都用实际全天曲线重算电池。重排少花 11.68 元，同时购电峰值增加 37.8 kW。[实验假设](docs/sensitivity.md) |
| 为什么省钱却可能增排？ | [45 分钟上机练习](docs/practical.md)核对两个时段，再分离用量与时段的影响 | [Jupyter 笔记本](examples/WattShift.ipynb)与[标准库脚本](examples/check_day.py)可读取完整结果 JSON。 |

网页有中文、英文、浅色、深色。**导出**可下载两页 HTML 实验报告、CSV、实验条件或完整计算结果。任务和输入数据不会自动保存在页面中，刷新前请导出。报告和原生 JSON 可能含自定义任务名，分享前应检查内容。

## 和 EnergyStorageLab 互通

[EnergyStorageLab](https://github.com/7iinny/EnergyStorageLab) 从电芯、温升和电池包延伸到微网。WattShift 继续研究多任务排程。使用在线版 v1.2.0 或更高版本的实验室可以直接互传场景，**接收页预览后由使用者确认**。

- **实验室 → 调度台**　从[单任务页](https://7iinny.github.io/EnergyStorageLab/#wattshift)发送。原有负荷与光伏倍率只应用一次。实验室不含购电碳强度，导入页会说明补入的合成参数。
- **调度台 → 实验室**　点击 EnergyStorageLab，选择整组回放或单项任务。整组保留一项任务并固定开工，其余按排程计入基础负荷。请在实验室的 **WattShift 页**核对。单项模式忽略其余任务，适合隔离变量。
- **离线**　下载专用 JSON，在另一应用导入。无储能回放对应“仅任务移时”。储能回放在实验室按成本重算，排放优先或综合目标的电池动作可能改变。完整多任务原件请另存 WattShift JSON。

用[工商业园区单任务](https://7iinny.github.io/WattShift/?preset=park)进行第一次核对。65 kW 连续 4 小时，运行时段为 11:00 至 15:00，联合成本应为 **918.51 元**。[双站验算](docs/interop.md) · [下载两份 CSV 核账](docs/replay-check.md)

若要检查各串联组能否执行联合计划，选 **导出 → 发送到 PackReplay**。在 [PackReplay](https://7iinny.github.io/PackReplay/) 调整组容量后，可把修正的调度上限交回本页重排。在线传输会替换任务名与编号。离线交接使用 **完整计算结果** JSON。[三站操作说明](https://github.com/7iinny/PackReplay/blob/main/docs/interop.md)

## 从计划到配电线路

在 **导出 → 发送到 FeederScope** 发送联合计划，或把 **完整计算结果** JSON 导入 [FeederScope](https://7iinny.github.io/FeederScope/)。在线发送使用编号任务，下载文件保留自定义名称。接收方先显示预览。

从 FeederScope 回传时，WattShift 1.2 起支持输入 `importCaps`，按 0 至 23 点给出 24 个非负的园区表计净购电上限，单位 kW。联合优化限制每小时的电网充电余量，并在净负荷过大时保留必要的放电。可行数、开工扫描与前沿只计满足上限的排程。另三组仍为未限额对照，可能超限。没有联合可行解时保留原实验。页面上可查看逐时限额或解除限额重算。

限额只约束园区净购电。重排后仍需在 FeederScope 核对潮流，有单组差异时还要在 PackReplay 复查实际中断。EnergyStorageLab 单任务复算不执行限额。含限额的输入、完整结果和回放存档使用 v2，需 WattShift 1.2 与 PackReplay 1.1 或更高版本。无限额的 v1 文件仍可导入。

## 本地运行与验收

只想使用网页时，[下载单文件](https://github.com/7iinny/WattShift/releases/latest/download/WattShift.html) 后双击打开。包含样例、报告和复算代码的 [课堂包](docs/study-pack.md) 也可以完全离线使用。

**命令行**需要 Node.js 24+。求解无需安装前端依赖。最后一条命令另需 Python 3.9+。

```sh
node scripts/solve.mjs --help
node scripts/solve.mjs examples/studio.json --objective carbon --csv
node scripts/solve.mjs --preset campus --scan
node scripts/solve.mjs examples/studio.json | python examples/check_day.py --rows joint
```

**开发网页**使用 pnpm 11 和锁文件。Windows 浏览器验收默认用 Edge，其他系统可先运行 `pnpm exec playwright install chromium`。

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

[输入、输出与 CLI](docs/formats.md) · [求解方法与数值边界](docs/solver.md) · [独立线性规划验算](verification/README.md) · [贡献指南](CONTRIBUTING.md)

## 模型边界与来源

- 单节点、一天 24 个整点区间、1 至 4 个不可中断的恒功率任务。搜索最多 24,000 个可行组合，超限会提示缩小窗口。无电网反送，允许弃光，电池首末 SOC 同为下限。
- 示例负荷、电价、光伏、碳强度均为合成输入。没有交流潮流、需量电费、电池热约束或完整寿命模型。仅供教学与复算，不用于设备控制、投资决策或核证减排。
- 购电排放按逐时购电量乘以对应碳强度后求和。计算范围只含购电，未包含设备制造或完整软件碳强度指标。[Green Software Foundation 的 SCI 说明](https://sci.greensoftware.foundation/) · [碳感知计算](https://learn.greensoftware.foundation/carbon-awareness/)
- [MIT 许可](LICENSE)。复用了 [EnergyStorageLab v1.1.0](https://github.com/7iinny/EnergyStorageLab/tree/v1.1.0) 的[储能核心及许可](src/core/eslab)。界面使用 [Radix Colors](https://github.com/radix-ui/colors)、[D3 Shape](https://github.com/d3/d3-shape)、[Lucide](https://github.com/lucide-icons/lucide) 和 [IBM Plex](https://github.com/IBM/plex)。构建产物附[第三方声明](https://7iinny.github.io/WattShift/NOTICE.txt)。
