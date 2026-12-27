# 独立数值验算 · Independent cross-check

[课堂练习](../docs/practical.md)从两行手算开始。只想核对一次导出的结果时，使用 Python 标准库即可。以下命令均在仓库根目录执行。

```sh
node scripts/solve.mjs examples/studio.json | python examples/check_day.py --rows joint
python verification/test_check_day.py -v
```

[check_day.py](../examples/check_day.py) 依据每项任务的开工时刻和额定功率重新构造负荷，再用充放电动作复算电量、购电、弃光、SOC、损耗、购电费、放电折旧和排放。它检查四份方案的全部 96 行。可把完整结果 JSON 路径作为第一个参数，`--rows` 只决定额外显示哪个方案。核对通过说明账本自洽。要检验调度是否最优，可继续运行下节。

## 复现独立求解

参考环境为 Node.js 24+ 和 Python 3.13。用虚拟环境安装 [NumPy 与 SciPy](requirements.txt)，无需安装前端依赖。以下是 Windows PowerShell 命令。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r verification/requirements.txt
.\.venv\Scripts\python.exe verification/verify.py
```

macOS 或 Linux 环境可将上面的 `.\.venv\Scripts\python.exe` 换成 `.venv/bin/python`。进入该虚拟环境后，还可以选择缩小或扩充复核范围。

```sh
python verification/verify.py --small --random 0
python verification/verify.py --small --random 120 --seed 0
```

默认运行 5 个项目预设（其中 `studio` 运行全部 3 种目标）、10 个手工场景和 12 个固定种子的随机场景。手工与随机场景均覆盖成本、排放、综合三种目标。共 73 次研究，其中 9 次预期无解。其余研究对应 5,000 个线性规划和 256 份方案的 6,144 行账本。`--small` 跳过 5 个项目预设。`--random` 指定额外场景数，`--seed` 指定首个种子。

## 单独核对净购电上限

在同一个 Python 环境运行 `python verification/verify_caps.py`。脚本用不同的变量表示合计购电、放电和库存，逐排程求解连续线性规划。默认检查 104 组研究，共 4,570 个线性规划，其中 940 个可行、3,630 个无解。检查包括联合可行组合数、三种优化目标、开工扫描与前沿。单个算例无解时也要验证 TypeScript 返回的失败原因。

For the hourly import ceilings, run `python verification/verify_caps.py` in the same environment. This independent LP formulation uses 72 variables per placement. Run `node --test tests/import-caps.test.mjs` for a separate small exhaustive inventory check without Python dependencies.

## 如何核对

1. [cases.py](cases.py) 构造单任务、四任务并发、固定零点开工、24:00 结束、时窗冲突、零容量、零功率、锁定 SOC、往返效率为一和目标同分等情形。
2. [oracle.py](oracle.py) 用笛卡尔积枚举开工时刻，逐小时筛掉超过并行上限的组合。对每个合法组合，先算无储能目标，再用 SciPy 的 `linprog(method="highs")` 独立求储能最优目标。线性规划只读原始输入和开工组合。
3. [verify.py](verify.py) 批量调用 TypeScript 的 `solve` 和 `evaluate`，对比组合数、目标值、四组开工时刻、固定某项开工时刻后的条件最优解及无解标记。同分按任务输入顺序比较，选字典序最小的开工向量。成本与排放前沿只核对当前目标下每个排程实际返回的点。它不覆盖同一排程下所有可能的电池动作。

每时段 1 h。若将负荷扣除光伏后的正部记为 `D`，余光记为 `S`，用 `u` 和 `g` 分别表示余光充电、购电充电，`d` 表示交流侧放电，`E` 表示高于最低 SOC 的电量，线性规划有 4 × 24 个变量。单程效率 `η` 取往返效率的正平方根。

JSON 中 `efficiency` 为往返效率的小数值，范围为 `[1e-8, 1]`。90% 应写作 `0.9`。下限 0.000001% 用于数值边界测试。四任务并发算例在此下限充入 4 kWh，只放出 4 × 10⁻⁸ kWh。即使容量或功率为零，仍要提供有效的效率。

```text
0 ≤ u ≤ S,   0 ≤ g,   u + g ≤ P,   0 ≤ d ≤ min(P, D)
E[t] = E[t−1] + η(u + g) − d/η,   E[−1] = E[23] = 0
0 ≤ E[t] ≤ capacity × (maxSoc − minSoc)
min Σ [rate × (D + g − d) + wear × d]
```

成本目标的 `rate` 为电价，`wear` 为单位放电折旧。排放目标的 `rate` 为电网排放因子，`wear` 取零。综合目标在电价上加上“碳价 × 排放因子 / 1000”，保留折旧。项目约定费率非负，且无上网收益。同一时段内保留净电量变化、抵消同时充放电、优先用余光充电，不会让目标变差。脚本还对这样还原的物理动作重新计分，核对它与线性规划的最优值一致。

数值比较采用绝对容差 2 × 10⁻⁸、相对容差 2 × 10⁻¹⁰。最优值可能对应多个逐时动作，核对目标值和物理约束即可。固定样本交叉验证不能证明任意输入的正确性。

## English quick start

Run the commands above from the project root using Node.js 24+ and Python 3.13. The first two commands check the four ledgers and deliberately corrupted examples using only the Python standard library. Use a virtual environment with the pinned dependencies for the optimization cross-check. On Unix, replace `.\.venv\Scripts\python.exe` with `.venv/bin/python`.

Enter round-trip efficiency as a fraction in `[1e-8, 1]`, including when capacity or power is zero. A 90% battery uses `0.9`. The four-job boundary case exercises the numerical floor and checks delivery of 4 × 10⁻⁸ kWh after charging 4 kWh.

Python enumerates the full start-time product, filters concurrent jobs, then solves one 96-variable SciPy/HiGHS LP per feasible schedule. The TypeScript engine provides observations only. The default run checks 73 studies, including 9 expected infeasibilities, 5,000 LPs and 6,144 hourly rows. Equivalent battery dispatches may tie. The check compares objective values and physical balances, and tests the earliest lexicographic start tuple. The frontier covers the returned dispatch for each schedule under the selected objective.
