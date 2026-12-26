"""比较同一场景的三份 WattShift 完整结果，文件顺序不限。Python 3.9+。"""

import argparse
import json
import math
from pathlib import Path

if __package__:
    from .check_day import audit, number, require
else:
    from check_day import audit, number, require


MODES = ("cost", "carbon", "blended")
UNITS = {"cost": "CNY", "carbon": "kg CO2e", "blended": "CNY"}


def same_inputs(a, b, path):
    """报告首个不一致的字段，保留作业和小时的顺序。"""
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(a.keys() | b.keys()):
            require(k in a and k in b, f"{path}.{k} 缺失")
            same_inputs(a[k], b[k], f"{path}.{k}")
    elif isinstance(a, list) and isinstance(b, list):
        require(len(a) == len(b), f"{path} 长度不同")
        for i, (x, y) in enumerate(zip(a, b)):
            same_inputs(x, y, f"{path}[{i}]")
    else:
        require(a == b and isinstance(a, bool) == isinstance(b, bool), f"{path} 不一致")


def compare(reports):
    """返回统一碳价和三组经账本复算的指标。仅比较收到的三个联合方案。"""
    runs = {}
    for i, data in enumerate(reports, 1):
        require(isinstance(data, dict) and type(data.get("version")) is int
                and data["version"] == 1 and isinstance(data.get("study"), dict)
                and isinstance(data.get("solution"), dict),
                f"第 {i} 份需要含 study 和 solution 的 v1 完整结果")
        mode = data["study"].get("objective")
        require(mode in MODES, f"第 {i} 份 objective 未知")
        require(mode not in runs, f"重复的目标 {mode}，每个目标只需一份结果")
        runs[mode] = data
    require(len(runs) == 3, "请各提供一份 cost、carbon、blended 结果")

    # 只有综合目标使用碳价。其余两份可以来自采用不同预设碳价的会话。
    def inputs(mode):
        return {k: v for k, v in runs[mode]["study"].items()
                if k not in ("objective", "carbonPrice")}

    reference = inputs("cost")
    for mode in ("carbon", "blended"):
        same_inputs(reference, inputs(mode), mode + ".study")
    price = number(runs["blended"]["study"].get("carbonPrice"), "blended.carbonPrice")
    require(0 <= price <= 1e6, "blended.carbonPrice 应在 0 到 1,000,000 元/吨之间")

    plans = {}
    scale = dict.fromkeys(MODES, 0.0)
    for mode in MODES:
        data = runs[mode]
        try:
            rows = audit(dict(data["study"], carbonPrice=price), data["solution"])["joint"]
        except (ValueError, KeyError, TypeError, AttributeError, IndexError, OverflowError) as exc:
            raise ValueError(f"{mode} 账本有误，{exc}") from exc
        cost = math.fsum(row["cost"] for row in rows)
        carbon = math.fsum(row["emissions"] for row in rows)
        plans[mode] = dict(starts=data["solution"]["plans"]["joint"]["starts"],
                           cost=cost, carbon=carbon, peak=max(row["grid"] for row in rows),
                           blended=cost + price * carbon / 1000)
        # 负荷与光伏相减后可能接近零。用相减前的量级定容差，避免固定金额
        # 下限掩盖小电价实验的真实差异。每个目标保留 64 个浮点间距。
        for row, factor in zip(rows, reference["intensity"]):
            gross = row["load"] + row["charge"] + row["pv"]
            scale["cost"] += gross * row["price"] + row["degradation"]
            scale["carbon"] += gross * factor
    scale["blended"] = scale["cost"] + price * scale["carbon"] / 1000

    # 同一列比较同一目标。该目标选出的方案应在这一列取最小值，允许并列。
    for metric in MODES:
        best = min(plans, key=lambda mode: plans[mode][metric])
        own, other = plans[metric][metric], plans[best][metric]
        require(own - other <= 64 * math.ulp(scale[metric]),
                f"{metric} 不等式不成立，{metric} 方案 {own:.12g} 高于 "
                f"{best} 方案 {other:.12g} {UNITS[metric]}")
    return price, plans


def fmt(value, signed=False):
    spec = ".4g" if 0 < abs(value) < 0.005 else ".2f"
    return format(value, ("+" if signed else "") + spec)


def render(price, plans):
    print(f"联合方案 / Joint plans     碳价 / Carbon price {price} CNY/t CO2e")
    print("Run       Starts         Cost/CNY   CO2e/kg   Peak/kW   Blend/CNY   Active score")
    for mode in MODES:
        p = plans[mode]
        starts = " ".join(f"{h:02d}" for h in p["starts"])
        print(f"{mode:<10}{starts:<12} {fmt(p['cost']):>10} {fmt(p['carbon']):>9} {fmt(p['peak']):>9}"
              f" {fmt(p['blended']):>11}   {fmt(p[mode])} {UNITS[mode]}")

    print("\n相对成本优先方案的变化 / Change from cost run")
    for mode in ("carbon", "blended"):
        delta = [fmt(plans[mode][k] - plans["cost"][k], True) for k in ("cost", "carbon", "peak")]
        print(f"{mode:<10}{delta[0]} CNY   {delta[1]} kg CO2e   {delta[2]} kW")

    print("\n逐列比较，允许并列 / Column checks, ties allowed")
    for metric in MODES:
        others = [m for m in MODES if m != metric]
        limit = min(plans[m][metric] for m in others)
        own = plans[metric][metric]
        symbol = "<=" if own <= limit else "~="  # 仅有浮点舍入差时标为近似相等。
        print(f"{metric:<10}{fmt(own)} {symbol} {fmt(limit)} {UNITS[metric]}"
              f"   min({', '.join(others)})")
    print("三份账本和三项比较通过。仅核对给定方案，未证明全局最优。")
    print("Checked the supplied plans only. Global optimality remains unverified.")


def read_report(path):
    try:
        return json.loads(path.read_bytes())
    except ValueError as exc:
        raise ValueError(f"{path.name} 无法解析为 JSON，{exc}") from exc


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reports", metavar="RESULT.json", type=Path, nargs=3,
                        help="各一份 cost、carbon、blended 完整结果，顺序不限")
    args = parser.parse_args()
    try:
        price, plans = compare(read_report(path) for path in args.reports)
    except (OSError, ValueError, OverflowError, RecursionError) as exc:
        raise SystemExit(f"比较失败，{exc}") from exc
    render(price, plans)


if __name__ == "__main__":
    main()
