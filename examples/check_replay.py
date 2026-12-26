"""逐小时核对两份整组排程 CSV。Compare two exported 24-hour replay ledgers."""

import argparse
import csv
from decimal import Decimal, DecimalException
from io import StringIO
from pathlib import Path
import sys


# EnergyStorageLab rounds its CSV values to nine decimal places. Use an absolute
# tolerance in each column's own units. SOC is a fraction, not a percentage.
LIMIT = Decimal("1e-9")
# WattShift, EnergyStorageLab, unit. Compare inputs before decisions and costs.
COLUMNS = (
    ("load_kw", "load_kw", "kW"),
    ("pv_kw", "pv_kw", "kW"),
    ("price_cny_kwh", "price", "CNY/kWh"),
    ("grid_kw", "grid_kw", "kW"),
    ("charge_kw", "charge_kw", "kW"),
    ("discharge_kw", "discharge_kw", "kW"),
    ("curtailed_kw", "curtailed_kw", "kW"),
    ("energy_end_kwh", "end_kwh", "kWh"),
    ("soc_end_fraction", "end_soc_fraction", "fraction"),
    ("loss_kwh", "loss_kwh", "kWh"),
    ("cost_cny", "cost_cny", "CNY"),
)
SOURCES = ("WattShift", "EnergyStorageLab")


def read_csv(path, side):
    """Support UTF-8 web downloads, CLI output and Windows PowerShell UTF-16 redirection."""
    source = SOURCES[side]
    try:
        raw = path.read_bytes()
        encoding = "utf-16" if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
        text = raw.decode(encoding)
        # A replay JSON is an input to the lab. Point to the right CSV before
        # the CSV reader mistakes JSON quotes for a malformed text field.
        records = [] if text.lstrip().startswith(("{", "[")) else [
            row for row in csv.reader(StringIO(text), strict=True) if row
        ]
    except OSError as exc:
        raise ValueError(f"{source} 无法读取文件 / Cannot open {path.name}") from exc
    except (UnicodeError, csv.Error) as exc:
        raise ValueError(f"{source} 文件编码或格式有误 / Expected a UTF-8 CSV") from exc
    required = {"hour"} | {pair[side] for pair in COLUMNS}
    header = [s.strip() for s in records[0]] if records else []
    if not required.issubset(header) or len(set(header)) != len(header):
        if side == 0:
            raise ValueError("第一份请选择 WattShift 的逐时账本 / First file must be the WattShift hourly ledger CSV.")
        raise ValueError("第二份请选择 EnergyStorageLab 的 WattShift 页计算结果 CSV。"
                         "先导入回放 JSON，再导出结果。 / Import the replay JSON in EnergyStorageLab, "
                         "then export Results CSV from its WattShift page.")
    if len(records) != 25:
        raise ValueError(f"{source} 需要 24 行小时数据 / Expected 24 hourly rows, got {len(records)-1}.")
    return header, records[1:]


def at_hour(table, side, hour):
    header, rows = table
    raw = rows[hour]
    label = f"{SOURCES[side]} {hour:02d}:00"
    if len(raw) != len(header):
        raise ValueError(f"{label} 列数与表头不符 / Wrong column count.")
    row = dict(zip(header, raw))
    if row["hour"].strip() not in (str(hour), f"{hour:02d}"):
        raise ValueError(f"{label} 小时缺失、重复或错序 / Expected hours 0 to 23 in order.")
    return row


def number(row, column, label):
    try:
        value = Decimal(row[column].strip())
        if value.is_finite():
            return value
    except DecimalException:
        pass
    raise ValueError(f"{label} {column} 需要有限数值 / Expected a finite number.")


def explain(column):
    if column == "load_kw":
        return ("请核对是否选择整组排程、保留任务的开工时刻和实验室的 WattShift 页。"
                " / Check Replay all starts, the locked job and the lab's WattShift page.")
    if column in ("pv_kw", "price_cny_kwh"):
        return ("请核对光伏倍率、逐时曲线和电价。 / Check PV scaling, hourly profiles and tariffs.")
    return ("请核对储能是否启用、参数与目标。实验室按成本重算，排放优先或综合调度可能不同。"
            " / Check storage, settings and objective. The lab optimizes for cost, "
            "so carbon or blended dispatch can differ.")


def check(wattshift, lab, inspect=None):
    left, right = read_csv(wattshift, 0), read_csv(lab, 1)
    total = Decimal(0)
    peak_error = Decimal(0)
    location = ""
    detail = []
    for h in range(24):
        a, b = at_hour(left, 0, h), at_hour(right, 1, h)
        interval = f"{h:02d}:00–{h+1:02d}:00"
        for ws, es, unit in COLUMNS:
            x = number(a, ws, f"WattShift {interval}")
            y = number(b, es, f"EnergyStorageLab {interval}")
            error = abs(x - y)
            if error >= LIMIT:
                label = ws if ws == es else f"{ws} / {es}"
                print(f"首个差异 / First mismatch   {interval}   {label}   [{unit}]")
                print(f"WattShift {x}    EnergyStorageLab {y}    |Δ| {error} >= {LIMIT}")
                print(explain(ws))
                return False
            if error > peak_error:
                peak_error = error
                location = f"   ({h:02d}:00 {ws}, {unit})"
            if ws == "cost_cny":
                total += x
            if h == inspect:
                detail.append(f"{ws:<20} {x:>22} {y:>17}  {unit}")
    if detail:
        print(f"{inspect:02d}:00–{inspect+1:02d}:00 {'WattShift':>31} {'EnergyStorageLab':>17}")
        print("\n".join(detail))
    print(f"核对通过 / Match   24 h × {len(COLUMNS)} = {24*len(COLUMNS)}")
    print(f"最大数值差 / Max |Δ|   {peak_error} < {LIMIT}{location}")
    print(f"全天运行成本 / Daily operating cost   {total:.2f} CNY")
    print("只核对共同列，未核对碳排或最优性。 / Shared columns only. Emissions and optimality are not checked.")
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("wattshift", type=Path, help="WattShift 逐时账本 / hourly ledger CSV")
    parser.add_argument("lab", type=Path, help="EnergyStorageLab 的 WattShift 页计算结果 / Results CSV")
    parser.add_argument("--hour", type=int, choices=range(24), metavar="0..23",
                        help="同时显示一个时段 / also show one matching hour")
    args = parser.parse_args()
    try:
        return 0 if check(args.wattshift, args.lab, args.hour) else 1
    except (ValueError, DecimalException) as exc:
        print(f"无法核对 / Input error   {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
