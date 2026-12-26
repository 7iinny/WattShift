# 复现与贡献 · Contributing

**先固定输入，再比较方案。** 最小问题报告包含场景 JSON、软件版本、目标、所选方案、预期和实际结果。网页支持导出实验条件。公开之前请替换任务名称与私有的负荷、电价或设备数据，最好给出一个合成样例。

For a reproducible issue, include a minimal synthetic study JSON, version, objective, selected plan, expected output and observed result. Replace names, private profiles, tariffs and equipment details before posting.

## 仓库结构 · Map

| 路径 / Path | 职责 / Role |
| --- | --- |
| `src/core/planner.ts` | 开工组合、并发约束、四方案、扫描表 / placements, constraints and conditional scans |
| `src/core/dispatch.ts` | 按目标求解，再按真实输入记账 / objective adapters and repricing |
| `src/core/eslab/` | [v1.1.0](https://github.com/7iinny/EnergyStorageLab/tree/v1.1.0) 的原始储能模块及许可 / pinned upstream storage code and license |
| `src/core/sensitivity.ts` | 固定开工与重新排程的光伏实验 / PV forecast scenarios |
| `src/core/files.ts` · `src/bridge.ts` | 文件解析、交换协议 / validated files and browser handoff |
| `src/ui/` · `src/report.ts` | 双语工作台和可打印的实验报告 / bilingual views and printable reports |
| `examples/` · `verification/` | 课堂用例与独立数值校核 / classroom inputs and independent verification |

Node.js 24+, pnpm 11. For browser checks use Edge on Windows or install Chromium with `pnpm exec playwright install chromium`. Set `BROWSER_CHANNEL` to select an installed Playwright channel.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm test:e2e
pnpm test:layout
pnpm screenshots
```

Pure-Python checks use Python 3.9+ and the standard library. Some tests run the local Node CLI. For the cross-project tests place both repositories side by side. See [verification](verification/README.md) for the optional SciPy environment and [exchange](docs/interop.md) for browser tests.

```sh
python verification/test_check_day.py
python verification/test_compare_objectives.py
python verification/test_check_replay.py
node verification/interop.mjs ../EnergyStorageLab
node verification/browser-interop.mjs ../EnergyStorageLab
```

## 改模型时 · Model changes

- 每个时段核对交流侧功率、SOC 与损耗。固定首末边界，四个方案须完成相同的任务电量。
- 目标值和运行成本分开核算。综合目标使用每吨碳价，输入因子以千克计。平局、无解、零容量、无光伏和极端值都要测。
- 升级储能模块时记录来源版本，保留许可，并与实验室逐时核对。界面需要中英文和键盘入口，离线版不得依赖 CDN。
- Verify AC balance, SOC, losses, terminal energy and invariant job energy. Keep costs separate from carbon scores. Test ties, infeasible inputs, zero capacity, no PV and numerical limits.
- Document upstream changes and retain license notices. Check both languages, keyboard access and offline operation.

## 生成离线包 · Build the kit

Run the packer **after** the last build. It rechecks the example reports, three objective cases and classroom scripts. The generated HTML and ZIP belong in the release, outside the source tree.

```sh
pnpm build
python scripts/study_pack.py
```

`dist/` is the static site. `release/` contains `WattShift.html`, `WattShift-study.zip` and `SHA256SUMS.txt`. Rebuild screenshots only when the presentation or examples change.
