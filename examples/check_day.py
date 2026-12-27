"""从 WattShift 完整结果 JSON 复算四份逐时账本。只用 Python 标准库。"""

import argparse
import json
import math
import sys
from pathlib import Path


HOURS = range(24)
PLANS = ("immediate", "shift", "battery", "joint")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def number(x, label):
    require(type(x) in (int, float) and math.isfinite(x), f"{label} 必须是有限数值")
    return x


def close(actual, expected, label):
    if not math.isclose(number(actual, label), expected, rel_tol=2e-10, abs_tol=2e-8):
        raise ValueError(f"{label} 实为 {actual:.12g}，应为 {expected:.12g}")


def job_profile(study, starts, key):
    """从开工时刻重建 24 小时任务负荷，避免直接信任结果中的 jobLoad。"""
    jobs = study["jobs"]
    require(1 <= len(jobs) <= 4 and len(starts) == len(jobs), f"{key} 任务数量有误")
    parallel = study["parallel"]
    require(type(parallel) is int and 1 <= parallel <= 4, "并行上限应为 1 至 4")
    load = [0.0] * 24
    active = [0] * 24
    for job, start in zip(jobs, starts):
        at = f"{key} {job['id']}"
        first, duration, deadline = job["earliest"], job["duration"], job["deadline"]
        require(all(type(x) is int for x in (start, first, duration, deadline)), f"{at} 需整点排程")
        end = start + duration
        require(0 <= first <= start < end <= deadline <= 24, f"{at} 越过时间窗口")
        fixed = job.get("fixed")
        require(fixed is None or (type(fixed) is int and start == fixed), f"{at} 固定开工时刻不符")
        power = number(job["power"], at)
        require(power > 0, f"{at} 功率应为正")
        for t in range(start, end):  # [start, end)，最后一个小时是 end - 1
            active[t] += 1
            require(active[t] <= parallel, f"{at} {t:02d}:00 超过并行上限")
            load[t] += power
    return load


def audit_plan(study, key, plan):
    """返回独立复算的逐时购电、电量、成本与排放，功率乘 1 h 即为时段电量。"""
    scenario = study["scenario"]
    hours, battery = scenario["hours"], scenario["battery"]
    factors = study["intensity"]
    simulation = plan["simulation"]
    rows = simulation["rows"]
    extra = job_profile(study, plan["starts"], key)
    require(len(hours) == len(factors) == len(rows) == len(plan["jobLoad"]) == 24,
            f"{key} 应有 24 个小时")
    cap, eff, wear, power = (number(battery[k], k) for k in ("capacity", "efficiency", "wear", "power"))
    require(1e-8 <= eff <= 1, "往返效率应在 1e-8 到 1 之间，含两端")
    require(min(cap, power, wear) >= 0, "容量、功率和单位折旧不能为负")
    require(0 <= number(battery["minSoc"], "最低 SOC") <= number(battery["maxSoc"], "最高 SOC") <= 1,
            "SOC 上下限有误")
    enabled = key in ("battery", "joint")
    require(simulation["strategy"] == ("optimal" if enabled else "baseline"), f"{key} 策略标记有误")
    limit = power if enabled else 0
    eta = math.sqrt(eff)  # 充、放电两侧各通过一次
    reserve = cap * battery["minSoc"]
    ceiling = cap * battery["maxSoc"]
    energy = reserve
    calculated = []
    caps = study.get("importCaps")
    if "importCaps" in study:
        require(isinstance(caps, list) and len(caps) == 24, "需提供 24 个净购电上限")
        require(plan.get("importCapsApplied") is (key == "joint"), f"{key} 限额标记错误")
    else:
        require("importCapsApplied" not in plan, f"{key} 不应含限额标记")

    for t in HOURS:
        h, row = hours[t], rows[t]
        at = f"{key} {t:02d}:00"
        require(type(row["hour"]) is int and row["hour"] == t, f"{at} 时段顺序错误")
        close(plan["jobLoad"][t], extra[t], at + " jobLoad")
        load = number(h["load"], at) + extra[t]
        pv, price = number(h["pv"], at), number(h["price"], at)
        factor = number(factors[t], at)
        require(min(h["load"], pv, price, factor) >= 0, f"{at} 输入不能为负")

        # 从电池动作恢复电网交换量。余光优先充电，放电不能超过剩余负荷。
        c, d = number(row["charge"], at), number(row["discharge"], at)
        require(0 <= c <= limit and 0 <= d <= limit and d <= max(load - pv, 0) + 2e-8,
                f"{at} 充放电超出允许范围")
        require(c == 0 or d == 0, f"{at} 同时充电和放电")
        grid = max(load + c - pv - d, 0)
        if caps is not None and key == "joint":
            site_cap = number(caps[t], "importCaps")
            require(0 <= site_cap <= 1e9 and grid <= site_cap + 2e-8, f"{at} 超过净购电上限")
        curtailed = max(pv - load - c, 0)
        change = eta * c - d / eta
        energy += change
        loss = c - d - change
        close(energy, min(ceiling, max(reserve, energy)), at + " 电池电量越界")
        bill = grid * price
        degradation = d * wear
        values = dict(load=load, pv=pv, price=price, grid=grid, curtailed=curtailed,
                      loss=loss, energy=energy, soc=energy / cap if cap else 0,
                      cost=bill + degradation)
        for field, expected in values.items():
            close(row[field], expected, at + " " + field)
        calculated.append(dict(values, job=extra[t], charge=c, discharge=d, bill=bill,
                               degradation=degradation, emissions=grid * factor))

    totals = {k: math.fsum(r[k] for r in calculated)
              for k in ("load", "pv", "grid", "curtailed", "charge", "discharge",
                        "loss", "bill", "degradation", "cost")}
    totals["peak"] = max(r["grid"] for r in calculated)
    totals["cycles"] = totals["discharge"] / (eta * cap) if cap else 0
    close(energy, reserve, key + " 末端电量")
    close(totals["discharge"], eff * totals["charge"], key + " 全天充放电关系")
    close(totals["grid"] + totals["pv"], totals["load"] + totals["curtailed"] + totals["loss"],
          key + " 全天能量平衡")
    for field, value in totals.items():
        close(simulation["summary"][field], value, f"{key} summary.{field}")

    emissions = math.fsum(r["emissions"] for r in calculated)
    cost = totals["cost"]
    scores = {"cost": cost, "carbon": emissions,
              "blended": cost + emissions * study["carbonPrice"] / 1000}
    close(plan["score"], scores[study["objective"]], key + " score")
    close(plan["cost"], cost, key + " cost")
    close(plan["peak"], totals["peak"], key + " peak")
    close(plan["emissions"], emissions, key + " emissions")
    return calculated


def audit(study, solution):
    require(number(study["carbonPrice"], "carbonPrice") >= 0, "碳价不能为负")
    require(study["objective"] in ("cost", "carbon", "blended"), "优化目标有误")
    work = math.fsum(j["duration"] * j["power"] for j in study["jobs"])
    results = {}
    for key in PLANS:
        rows = audit_plan(study, key, solution["plans"][key])
        close(math.fsum(r["job"] for r in rows), work, key + " 工作量")
        results[key] = rows
    return results


def valid_result(data):
    """Version 1 predates import limits. Version 2 requires them in study."""
    return (isinstance(data, dict) and type(data.get("version")) is int
            and isinstance(data.get("study"), dict) and isinstance(data.get("solution"), dict)
            and "importCaps" not in data
            and data["version"] == (2 if "importCaps" in data["study"] else 1))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("result", nargs="?", default="-", help="完整结果 JSON，默认从标准输入读取")
    parser.add_argument("--rows", choices=PLANS, help="同时列出指定方案的逐时复算值")
    args = parser.parse_args()
    try:
        raw = sys.stdin.buffer.read() if args.result == "-" else Path(args.result).read_bytes()
        data = json.loads(raw)
        require(valid_result(data), "请提供含 version、study 和 solution 的完整结果 JSON，含净购电上限时需 v2")
        results = audit(data["study"], data["solution"])
    except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError) as exc:
        raise SystemExit(f"核对失败，{exc}") from exc

    print("方案          任务电量/kWh    购电/kWh      成本/元     排放/kg CO2e")
    for key, rows in results.items():
        values = [math.fsum(r[k] for r in rows) for k in ("job", "grid", "cost", "emissions")]
        print(f"{key:<11}" + "".join(f"{v:13.4f}" for v in values))
    if args.rows:
        print(f"\n{args.rows}   任务/kW     购电/kWh     末电量/kWh    成本/元    排放/kg CO2e")
        for hour, row in enumerate(results[args.rows]):
            fields = ("job", "grid", "energy", "cost", "emissions")
            print(f"{hour:02d}:00" + "".join(f"{row[k]:12.5f}" for k in fields))
    print("核对通过，4 个方案共 96 行。此检查不判断最优性。")


if __name__ == "__main__":
    main()
