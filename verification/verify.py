"""Compare WattShift with exhaustive task placement and a separate LP per permitted placement."""

import argparse
import json
import math
from pathlib import Path
import subprocess
import sys

from cases import OBJECTIVES, random_day, small_cases
from oracle import placements, scores

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "examples"))
from check_day import audit, close, require  # noqa: E402


# This adapter invokes the public solver and reprices each Python-supplied tuple.
# Node supplies no constraints, enumeration logic or expected values to the LP.
BRIDGE = """
import { readFileSync } from 'node:fs'
import { solve, evaluate } from './src/core/planner.ts'
const batch = JSON.parse(readFileSync(0, 'utf8'))
process.stdout.write(JSON.stringify(batch.map(({study, starts}) => {
  try {
    const solution = solve(study)
    const checks = starts.map(s => {
      const {score, cost, emissions, peak} = evaluate(study, s)
      return {score, cost, emissions, peak, idle: evaluate(study, s, false).score}
    })
    return {solution, checks}
  } catch (e) {
    return {error: e.message, code: e.code}
  }
})))
"""


def engine(batch):
    proc = subprocess.run(
        ["node", "--input-type=module", "--eval", BRIDGE], cwd=ROOT, check=True,
        input=json.dumps(batch, allow_nan=False), stdout=subprocess.PIPE, encoding="utf-8", timeout=120,
    )
    return json.loads(proc.stdout)


def studies(args):
    if not args.small:
        for name in ("studio", "park", "campus", "cluster", "residential"):
            study = json.loads((ROOT / "examples" / f"{name}.json").read_bytes())
            for mode in OBJECTIVES if name == "studio" else [study["objective"]]:
                yield name, dict(study, objective=mode)
    for name, study in small_cases():
        for mode in OBJECTIVES:
            yield name, dict(study, objective=mode)
    for seed in range(args.seed, args.seed + args.random):
        study = random_day(seed)
        for mode in OBJECTIVES:
            yield f"seed-{seed}", dict(study, objective=mode)


def best(entries, index):
    """LP optima need not have unique dispatch vectors. Break schedule ties by start tuple."""
    optimum = min(v[index] for v in entries.values())
    return min(s for s, v in entries.items()
               if math.isclose(v[index], optimum, rel_tol=2e-13, abs_tol=1e-11))


def check_point(point, actual, label):
    key = tuple(point["starts"])
    require(key in actual, f"{label} not feasible: {key}")
    for field in ("score", "cost", "emissions", "peak"):
        close(point[field], actual[key][field], f"{label} {key} {field}")


def check_frontier(front, actual):
    """Every returned point is real. Every omitted point is weakly dominated by a returned one."""
    for item in front:
        check_point(item, actual, "frontier")
    for a, b in zip(front, front[1:]):
        require(a["cost"] < b["cost"] and a["emissions"] > b["emissions"],
                "frontier must have strictly increasing cost and decreasing emissions")
    for starts, item in actual.items():
        require(any(p["cost"] <= item["cost"] and p["emissions"] <= item["emissions"]
                    for p in front), f"missing frontier point for {starts}")


def verify_case(name, study, count, starts, response):
    if not starts:
        require(response.get("code") == "parallel", f"expected infeasibility, got {response.get('error')}")
        return 0.0
    require("error" not in response, response.get("error"))
    solution = response["solution"]
    require((solution["combinations"], solution["feasible"]) == (count, len(starts)),
            "invalid search counts")
    audit(study, solution)

    actual = dict(zip(starts, response["checks"], strict=True))
    oracle = {}
    worst = 0.0
    for s in starts:
        baseline, optimum = scores(study, s)
        oracle[s] = baseline, optimum
        close(actual[s]["idle"], baseline, f"no storage {s}")
        close(actual[s]["score"], optimum, f"storage LP {s}")
        worst = max(worst, abs(actual[s]["score"] - optimum))

    targets = {"immediate": starts[0], "battery": starts[0],
               "shift": best(oracle, 0), "joint": best(oracle, 1)}
    for key, target in targets.items():
        plan = solution["plans"][key]
        require(tuple(plan["starts"]) == target, f"{key} starts {plan['starts']}, expected {target}")
        with_storage = key in ("joint", "battery")
        close(plan["score"], oracle[target][int(with_storage)], key + " objective")
        if with_storage:
            check_point(plan, actual, key)

    require(len(solution["byStart"]) == len(study["jobs"]), "wrong number of start scans")
    for i, scan in enumerate(solution["byStart"]):
        require(len(scan) == 24, f"job {i} needs 24 scan slots")
        for hour, point in enumerate(scan):
            legal = {s: v for s, v in oracle.items() if s[i] == hour}
            label = f"job {i} fixed at {hour:02d}:00"
            if not legal:
                require(point is None, label + " should be infeasible")
                continue
            target = best(legal, 1)
            require(point is not None and tuple(point["starts"]) == target,
                    f"{label} expected {target}")
            check_point(point, actual, label)
    check_frontier(solution["frontier"], actual)

    mode = OBJECTIVES.index(study["objective"])
    if name == "three-winners":
        require(targets["joint"] == (mode,), "wrong winner in the hand example")
        close(oracle[targets["joint"]][1], (0.40, 0.10, 1.16)[mode], "hand score")
    if name == "conversion":
        close(oracle[targets["joint"]][1], (1.7768, 0.4, 3.4148)[mode], "hand conversion")
    if name == "fixed-zero":
        require(starts[0] == (0, 1, 0, 2), "wrong first feasible schedule")
    if name == "four-at-once":
        summary = solution["plans"]["battery"]["simulation"]["summary"]
        close(summary["charge"], 4, "PV charge at efficiency floor")
        require(math.isclose(summary["discharge"], 4e-8, rel_tol=1e-10),
                "wrong discharge at efficiency floor")
    return worst


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--small", action="store_true", help="skip the five application examples")
    parser.add_argument("--random", type=int, default=12, help="number of random studies to add")
    parser.add_argument("--seed", type=int, default=20261226, help="first random seed")
    args = parser.parse_args()
    if args.random < 0:
        parser.error("--random must be nonnegative")

    cases = [(name, s, *placements(s)) for name, s in studies(args)]
    requests = [dict(study=s, starts=starts) for _, s, _, starts in cases]
    results = engine(requests)
    solves = 0
    rejected = 0
    max_error = dict.fromkeys(OBJECTIVES, 0.0)
    for (name, study, count, starts), response in zip(cases, results, strict=True):
        mode = study["objective"]
        try:
            error = verify_case(name, study, count, starts, response)
        except (AssertionError, KeyError, TypeError, ValueError) as exc:
            raise SystemExit(f"FAIL {name}/{mode}: {exc}") from exc
        solves += len(starts)
        rejected += not starts
        max_error[mode] = max(max_error[mode], error)
        if name in {"studio", "park", "campus", "cluster", "residential"}:
            plan = response["solution"]["plans"]["joint"]
            print(f"{name:12s} {mode:8s} {len(starts):4d}/{count:<4d}  "
                  f"{str(plan['starts']):15s}  CNY {plan['cost']:.4f}  "
                  f"kg CO2e {plan['emissions']:.4f}", flush=True)
    print(f"PASS {len(cases)} studies, {rejected} infeasible, {solves} independent LPs")
    print(f"PASS {(len(cases) - rejected) * 4} plans, {(len(cases) - rejected) * 96} hourly rows")
    print("Max absolute objective differences:",
          ", ".join(f"{k}={v:.3g}" for k, v in max_error.items()))


if __name__ == "__main__":
    main()
