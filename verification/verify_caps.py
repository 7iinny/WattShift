"""Verify import caps independently with one continuous, 72-variable HiGHS LP per placement.

Run from WattShift with the packages in verification/requirements.txt and Node.js 24.
The LP uses stored energy, billed imports and discharge. It receives no engine actions.
"""

import argparse
import json
import math
import subprocess
from random import Random

import numpy as np
from scipy.optimize import linprog

from cases import OBJECTIVES, example, job, random_day, small_cases
from oracle import DAY, DIFF, I, ZERO, placements
from verify import ROOT, audit, best, check_frontier, close, require


BRIDGE = """
import { readFileSync } from 'node:fs'
import { solve, evaluate } from './src/core/planner.ts'
function attempt(run) {
  try { return run() }
  catch (e) {
    if (e.code === 'network' || e.code === 'parallel') return {error: e.code}
    throw e
  }
}
const batch = JSON.parse(readFileSync(0, 'utf8'))
process.stdout.write(JSON.stringify(batch.map(({study, starts}) => ({
  result: attempt(() => solve(study)),
  checks: starts.map(s => attempt(() => {
    const {score, cost, emissions, peak, simulation, importCapsApplied} = evaluate(study, s)
    const actions = simulation.rows.map(row => [row.charge, row.discharge, row.grid])
    return {score, cost, emissions, peak, importCapsApplied, actions}
  })),
}))))
"""


def fixed_lp(study, starts):
    """Use the epigraph of the piecewise-linear import function, including PV curtailment."""
    b, hours = study["scenario"]["battery"], study["scenario"]["hours"]
    power, eta = b["power"], math.sqrt(b["efficiency"])
    usable = b["capacity"] * (b["maxSoc"] - b["minSoc"])
    extra = [math.fsum(j["power"] for j, s in zip(study["jobs"], starts)
                       if s <= t < s + j["duration"]) for t in DAY]
    net = np.array([h["load"] + extra[t] - h["pv"] for t, h in enumerate(hours)])
    maximum = np.minimum(power, np.maximum(net, 0))
    prices = np.array([h["price"] for h in hours])
    intensity = np.array(study["intensity"])
    money, carbon = {"cost": (1, 0), "carbon": (0, 1),
                     "blended": (1, study["carbonPrice"] / 1000)}[study["objective"]]
    rate, wear = money * prices + carbon * intensity, money * b["wear"]
    caps = np.array(study["importCaps"])

    # Let z = E[t] - E[t-1] in DC kWh above reserve. Imports for an hourly interval
    # are max(0, net + z/eta, net + eta*z), and AC discharge is max(0, -eta*z).
    # Nonnegative prices and wear allow the epigraph bounds to be tight at optimum.
    matrix = np.block([[DIFF / eta, -I, ZERO], [eta * DIFF, -I, ZERO],
                       [-eta * DIFF, ZERO, -I], [DIFF, ZERO, ZERO]])
    rhs = np.concatenate([-net, -net, np.zeros(24), np.full(24, eta * power)])
    bounds = [(0, usable)] * 23 + [(0, 0)] + [(0, x) for x in caps] + [(0, x) for x in maximum]
    obj = np.concatenate([np.zeros(24), rate, np.full(24, wear)])
    scale = max(abs(obj)) or 1.0
    lp = linprog(obj / scale, A_ub=matrix, b_ub=rhs, bounds=bounds, method="highs",
                 options={"primal_feasibility_tolerance": 1e-10, "dual_feasibility_tolerance": 1e-10})
    if lp.status == 2:
        return None
    require(lp.success, lp.message)
    # Recover physical actions even at hours with zero objective weights.
    z = DIFF @ lp.x[:24]
    c, d = np.maximum(z, 0) / eta, np.maximum(-z, 0) * eta
    grid = np.maximum(0, net + c - d)
    require(np.all(grid <= caps + 2e-8) and np.all(c <= power + 2e-8)
            and np.all(d <= maximum + 2e-8), "LP reconstruction violates a physical bound")
    score = math.fsum(rate * grid + wear * d)
    close(score, lp.fun * scale, "LP physical score")
    return score, (net, prices, intensity, maximum, power, eta, usable, caps, b["wear"], money, carbon)


def check_dispatch(point, data):
    net, prices, intensity, maximum, power, eta, usable, caps, wear, money, carbon = data
    c, d, reported = np.asarray(point["actions"]).T
    require(point["importCapsApplied"] is True, "missing import cap marker")
    require(np.all((c >= 0) & (c <= power) & (d >= 0) & (d <= maximum + 2e-8)
                   & ((c == 0) | (d == 0))), "invalid AC action")
    energy = np.cumsum(eta * c - d / eta)
    require(np.all((energy >= -2e-8) & (energy <= usable + 2e-8)) and abs(energy[-1]) <= 2e-8,
            "violated stored energy or terminal constraint")
    grid = np.maximum(0, net + c - d)
    require(np.all(grid <= caps + 2e-8) and np.all(abs(reported - grid) <= 2e-8),
            "invalid metered purchase or exceeded cap")
    cost, emissions = math.fsum(prices * grid + wear * d), math.fsum(intensity * grid)
    for k, v in (("cost", cost), ("emissions", emissions), ("peak", max(grid)),
                 ("score", money * cost + carbon * emissions)):
        close(point[k], v, k)


def cases(args):
    if not args.small:
        # Same physical profile as the replanned 108 kWh example, no other repository needed.
        studio = json.loads((ROOT / "examples/studio.json").read_bytes())
        studio["scenario"]["battery"].update(capacity=108, maxSoc=0.82)
        for cap in (130, 126.316, 115.4):
            for mode in OBJECTIVES if cap == 126.316 else ("cost",):
                yield f"studio-{cap}", dict(studio, objective=mode, importCaps=[cap] * 24)

    # Two kWh surplus PV plus 2 kWh of grid purchases can deliver exactly 3.24 kWh.
    mix = example([job("a", 1, 2, power=3.24)], [(0, 1, 3, 2.0, 0.7)], wear=1.2)
    solar = example([job("a", 1, 2, power=4)], [(0, 0, 12, 1.0, 0.7)], efficiency=1)
    defer = example([job("a", 2, 3, power=4)],
                    [(0, 0, 4, 1, 0.3), (1, 4, 0, 5, 0.9)], efficiency=1)
    for name, study, caps in [
        ("mandatory-mix", mix, [2]), ("miss-by-1e-5", mix, [1.99999]),
        ("curtailed-at-zero-cap", solar, []), ("save-for-later", defer, [0, 4]),
        ("empty-at-midnight", example([job("a", 0, 1, power=1)]), []),
    ]:
        for mode in OBJECTIVES:
            yield name, dict(study, objective=mode, importCaps=caps + [0] * (24 - len(caps)))
    for name, study in small_cases():
        for mode in OBJECTIVES:
            yield name, dict(study, objective=mode, importCaps=[2.5] * 24)
    for seed in range(args.seed, args.seed + args.random):
        study = random_day(seed)
        rng = Random(seed)
        # Tighten selected hours after the first possible charge. Keep the rest variable.
        caps = [max(0, h["load"] - h["pv"] + rng.uniform(-3 if t else 0, 18))
                for t, h in enumerate(study["scenario"]["hours"])]
        for mode in OBJECTIVES:
            yield f"seed-{seed}", dict(study, objective=mode, importCaps=caps)


def compare(study, count, starts, response):
    solution = response["result"]
    actual, expected = {}, {}
    worst = 0.0
    for s, point in zip(starts, response["checks"], strict=True):
        answer = fixed_lp(study, s)
        if answer is None:
            require(point.get("error") == "network", f"{s}: engine accepted LP-infeasible starts")
            continue
        require("error" not in point, f"{s}: engine rejected LP-feasible starts")
        score, data = answer
        check_dispatch(point, data)
        close(point["score"], score, f"{s} optimum")
        worst = max(worst, abs(point["score"] - score))
        expected[s], actual[s] = (score,), point
    if not expected:
        require(solution.get("error") == ("network" if starts else "parallel"),
                "incorrect infeasibility status")
        return 0, worst
    require("error" not in solution, "expected a feasible schedule")
    require((solution["combinations"], solution["feasible"]) == (count, len(expected)),
            "incorrect schedule counts")
    audit(study, solution)
    joint = solution["plans"]["joint"]
    require(tuple(joint["starts"]) == best(expected, 0), "wrong optimal starts")
    close(joint["score"], min(v[0] for v in expected.values()), "optimal joint score")
    require(len(solution["byStart"]) == len(study["jobs"]), "wrong number of job scans")
    for j, scan in enumerate(solution["byStart"]):
        require(len(scan) == 24, "expected 24 scan entries per job")
        for h, point in enumerate(scan):
            subset = {s: v for s, v in expected.items() if s[j] == h}
            if not subset:
                require(point is None, f"job {j} start {h} must be infeasible")
            else:
                key = best(subset, 0)
                require(point and tuple(point["starts"]) == key, f"job {j} start {h} optimum")
                close(point["score"], expected[key][0], f"job {j} start {h} score")
    check_frontier(solution["frontier"], actual)
    return len(expected), worst


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--small", action="store_true", help="skip five full-sized studio studies")
    parser.add_argument("--random", type=int, default=18, help="number of seeded random days")
    parser.add_argument("--seed", type=int, default=20261227)
    args = parser.parse_args()
    if args.random < 0:
        parser.error("--random must be nonnegative")
    studies = [(name, study, *placements(study)) for name, study in cases(args)]
    batch = [dict(study=study, starts=starts) for _, study, _, starts in studies]
    proc = subprocess.run(["node", "--input-type=module", "--eval", BRIDGE], cwd=ROOT,
                          input=json.dumps(batch, allow_nan=False), stdout=subprocess.PIPE,
                          encoding="utf-8", check=True, timeout=120)
    total = accepted = impossible = 0
    worst = dict.fromkeys(OBJECTIVES, 0.0)
    for (name, study, count, starts), response in zip(studies, json.loads(proc.stdout), strict=True):
        mode = study["objective"]
        try:
            feasible, error = compare(study, count, starts, response)
        except (ValueError, TypeError, KeyError, AssertionError) as exc:
            raise SystemExit(f"FAIL {name}/{mode}: {exc}") from exc
        total += len(starts)
        accepted += feasible
        impossible += not feasible
        worst[mode] = max(error, worst[mode])
        if name.startswith("studio-"):
            status = "infeasible"
            if feasible:
                plan = response["result"]["plans"]["joint"]
                status = f"{plan['starts']}  cost {plan['cost']:.6f}  peak {plan['peak']:.3f} kW"
            print(f"{name:16s} {mode:8s} {feasible}/{len(starts)}  {status}", flush=True)
    print(f"PASS {len(studies)} studies ({impossible} infeasible), {total} LPs "
          f"({accepted} feasible, {total - accepted} infeasible)")
    print("Max absolute objective difference:", ", ".join(f"{k}={v:.3g}" for k, v in worst.items()))


if __name__ == "__main__":
    main()
