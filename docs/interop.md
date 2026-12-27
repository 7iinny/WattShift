# 与 EnergyStorageLab 对账 · Cross-check with EnergyStorageLab

[数据字典与命令行 · Files and CLI](formats.md)

## 串联组回放与重排 · PackReplay

1. 选 **导出 → 发送到 PackReplay**。即使正在查看其他方案，也发送联合优化的 24 小时指令。在线只传重排所需的输入、已替换任务名和编号的任务参数、联合开工时刻、成本、逐时充放电和已有的原始组参数。离线选 **完整计算结果**，在 [PackReplay](https://7iinny.github.io/PackReplay/) 导入 `WattShift-result.json`。
2. 在 PackReplay 设置组差异，选 **交回 WattShift**。新页面先预览，确认应用后重新求解。离线可导入 `WattShift-from-PackReplay.json`，也可在本仓库运行 `node scripts/solve.mjs WattShift-from-PackReplay.json`。
3. 再发回 PackReplay 或下载完整结果，核对能否执行。可选的 `study.packReplay` 只保存电池包、各组容量与初始 SOC、原单组上下限。求解器按 `scenario.battery` 调度，不会再次降额。若在设置中改动容量、最低 SOC 或把上限提高到原单组边界之外，旧组参数随之解除关联。[三站复算步骤](https://github.com/7iinny/PackReplay/blob/main/docs/interop.md)

Use **Export → Send to PackReplay** for joint dispatch with job names and IDs replaced. Numeric profiles remain in the transfer. For file exchange, download **Full results**. After importing a revised study, confirm the preview and export the newly optimized plan. The optional `packReplay` metadata preserves the original group limits for the next replay. The optimizer only reads the grid-side battery limits.

## 双站命令行核对 · Command-line cross-check

把 WattShift 与 [EnergyStorageLab](https://github.com/7iinny/EnergyStorageLab) 两份源码放在同一父目录。使用 Node.js 24+，在 WattShift 根目录运行。脚本只读本地文件，直接调用两个项目的 TypeScript 核心和命令行，无需安装前端依赖。

Place both checkouts side by side. From WattShift, run the following with Node.js 24+. The check uses both local engines and CLIs without installing browser dependencies.

```sh
node verification/interop.mjs ../EnergyStorageLab
```

可将最后一个参数换成带引号的实验室路径。建议使用 EnergyStorageLab v1.2.0，场景格式仍为 v1。任一断言失败时，进程以非零状态退出。
A quoted path to another lab checkout also works. Use EnergyStorageLab v1.2.0 with the v1 profile format. A failed assertion exits with a nonzero status.

## 亲自复算 · Try the pipes

```sh
node ../EnergyStorageLab/scripts/run.mjs --profile | node scripts/solve.mjs - --lab 1 | node ../EnergyStorageLab/scripts/run.mjs - --wattshift
node scripts/solve.mjs --replay 2 | node ../EnergyStorageLab/scripts/run.mjs - --wattshift
node scripts/solve.mjs --plan shift --replay 2 | node ../EnergyStorageLab/scripts/run.mjs - --wattshift --strategy baseline
```

查看输出的 `start` 和 `simulation.summary.cost`。任务编号从 1 起算，金额是含电池放电折旧的全天运行成本。
Read `start` and `simulation.summary.cost`. Job numbers start at 1. The daily cost includes battery wear.

| 输入 / Input                                                   | 开工 / Start | 成本 / CNY |
| -------------------------------------------------------------- | ------------ | ---------: |
| 园区单任务往返 / Park single-job round trip                    | 11:00        |     918.51 |
| 默认工作室联合优化，回放任务 2 / Studio joint replay via job 2 | 11:00        |   1,091.97 |
| 工作室仅移时，回放任务 2 / Studio shift-only replay via job 2  | 11:00        |   1,263.53 |

- **单任务 / Single.** `--lab N` 只发送第 N 项任务。已锁定的开工时刻会缩窄成唯一可行的窗口。 / Exports one job. A fixed start becomes a window with just one legal placement.
- **整组 / Replay.** `--replay N` 将其他任务按原开工时刻计入基础负荷，再锁定第 N 项。避免重复添加负荷。 / Folds the other scheduled jobs into base demand and fixes job N. Do not add those loads again.
- **储能策略 / Storage.** 实验室 CLI 的 `--wattshift` 默认重新执行成本最优储能调度。复算 `immediate` 或 `shift` 时要显式加 `--strategy baseline`。 / The lab CLI defaults to least-cost storage dispatch under `--wattshift`. Pass `--strategy baseline` for either no-storage plan.

## 核对范围 · What is checked

[验算脚本](../verification/interop.mjs)覆盖四种场地的 44 个开工点、四类方案、整组回放、零点锁定、24:00 结束、并发冲突与倍率边界。比较每小时负荷、购电、充放电、成本和全天总成本。倍率可能折入曲线，跨仓对比以倍率生效后的数值为准。

The check compares four sites and 44 fixed starts, all four plans, multi-job replays, midnight locks, a 24:00 finish, concurrency conflicts and scaling limits. It checks hourly demand, grid imports, charging, discharging and cost, plus the daily total. Scaling can be folded into hourly data, so compare effective loads and solar generation.

**排放优先的反例。** 算力中心按排放优化时，联合方案成本为 2,853.73 元。回放保留任务时刻和负荷，实验室按电费与折旧重新调度电池，得到 2,648.00 元。排放因子和碳价不随 v1 场景传递，两个目标下的储能轨迹与费用可能不同。

**Carbon-first example.** The cluster spends ¥2,853.73 under emissions minimization. With the same schedule and load, cost-based battery dispatch in the lab gives ¥2,648.00. The v1 exchange excludes carbon factors and carbon prices, so battery flows and costs can differ.

## 双站浏览器测试 · Browser round trip

使用 Node.js 24+、pnpm 11 和 Playwright。先在两个仓库分别运行 `pnpm install --frozen-lockfile` 和 `pnpm build`。Windows 默认使用 Edge。其他平台若缺少 Chromium，在 WattShift 目录运行 `pnpm exec playwright install chromium`。

Use Node.js 24+, pnpm 11 and Playwright. Run `pnpm install --frozen-lockfile` and `pnpm build` in each checkout. Windows defaults to Edge. On other platforms, install Chromium with `pnpm exec playwright install chromium` in WattShift if needed.

在 WattShift 根目录运行[双站测试](../verification/browser-interop.mjs)。默认用本地两个 `dist/` 响应正式网址，浏览器真实打开新标签页，无需启动服务器。

Run from WattShift. By default, Playwright serves both production URLs from local `dist/` directories and opens real tabs. No server is needed.

```sh
node verification/browser-interop.mjs ../EnergyStorageLab
```

发布后可单独运行下方命令访问两个公开站点。该模式需要联网和 WattShift 的浏览器测试依赖，无需本地构建。每个用例使用全新的匿名浏览器环境。

After deployment, use the following command to check both public sites. This mode needs network access and WattShift’s browser test dependencies. It skips both local builds. Each case runs in a fresh anonymous browser context.

```sh
node verification/browser-interop.mjs --live
```

测试覆盖双向发送回执、预览、取消和确认，并验证同源无关窗口发来的场景不会触发导入。居民社区单任务从实验室发往 WattShift 再回传，原标签页保留原任务窗口。该往返、光储算力园区联合优化与无储能回放各下载一份实验室 CSV，逐项对照 WattShift 计算的 24 行 × 12 列数据。CSV 保留九位小数，各数值的绝对误差须小于 `1e-9`。

The test checks receipts, preview, cancellation and confirmation both ways. It verifies that an unrelated tab on the same origin cannot trigger an import. A residential job goes from the lab to WattShift and back, leaving its original scheduling window intact in the first tab. This round trip and the solar compute park’s joint and no-storage replays each compare all 24 rows × 12 columns of a downloaded lab CSV against WattShift. The CSV rounds to nine decimal places, so each absolute difference must be below `1e-9`.
