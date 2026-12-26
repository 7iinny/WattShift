"""Independent 24 h LP for one fixed set of task starts. No dispatch code is shared."""

from itertools import product
from math import fsum, prod, sqrt

import numpy as np
from scipy.optimize import linprog


DAY = range(24)
I = np.eye(24)
ZERO = np.zeros_like(I)
DIFF = I - np.eye(24, k=-1)


def placements(study):
    """Enumerate the entire Cartesian product, then test hourly overlap independently."""
    windows = []
    for job in study["jobs"]:
        fixed = job.get("fixed")
        options = range(job["earliest"], job["deadline"] - job["duration"] + 1)
        windows.append(options if fixed is None else [fixed])

    legal = []
    for starts in product(*windows):
        occupied = [range(s, s + j["duration"]) for s, j in zip(starts, study["jobs"])]
        if all(sum(t in run for run in occupied) <= study["parallel"] for t in DAY):
            legal.append(starts)
    return prod(map(len, windows)), legal


def scores(study, starts):
    """Return objective without storage, and the independently optimized LP objective."""
    b = study["scenario"]["battery"]
    hours = study["scenario"]["hours"]
    jobs = study["jobs"]
    if not 1e-8 <= b["efficiency"] <= 1:
        raise ValueError("Round-trip efficiency must be in [1e-8, 1]")
    eta = sqrt(b["efficiency"])
    power = b["power"]
    usable = b["capacity"] * (b["maxSoc"] - b["minSoc"])
    task = [fsum(j["power"] for s, j in zip(starts, jobs) if s <= t < s + j["duration"])
            for t in DAY]
    net = np.array([h["load"] + task[t] - h["pv"] for t, h in enumerate(hours)])
    deficit = np.maximum(net, 0)
    surplus = np.maximum(-net, 0)

    # Objective weights on the actual import bill and on kg of operational emissions.
    money, carbon = {
        "cost": (1, 0),
        "carbon": (0, 1),
        "blended": (1, study["carbonPrice"] / 1000),
    }[study["objective"]]
    rate = money * np.array([h["price"] for h in hours]) + carbon * np.array(study["intensity"])
    wear = money * b["wear"]
    baseline = fsum(rate * deficit)

    # Four blocks: charge from surplus PV, charge from grid, discharge, energy above reserve.
    # E[t] - E[t-1] = eta * (pv_charge + grid_charge) - discharge / eta.
    # The variable part of the objective includes the avoided grid purchase on discharge.
    objective = np.concatenate([np.zeros(24), rate, wear - rate, np.zeros(24)])
    scale = max(abs(objective)) or 1.0
    bounds = ([(0, min(power, s)) for s in surplus] + [(0, power)] * 24 +
              [(0, min(power, d)) for d in deficit] + [(0, usable)] * 23 + [(0, 0)])
    result = linprog(
        objective / scale,
        A_eq=np.hstack([-eta * I, -eta * I, I / eta, DIFF]),
        b_eq=np.zeros(24),
        A_ub=np.hstack([I, I, ZERO, ZERO]),
        b_ub=np.full(24, power),
        bounds=bounds,
        method="highs",
        options={"dual_feasibility_tolerance": 1e-10, "primal_feasibility_tolerance": 1e-10},
    )
    if not result.success:
        raise AssertionError(f"LP {starts}: {result.message}")

    # Reconstruct one physical, mutually exclusive action from the LP's net energy change.
    # With nonnegative rates and wear, cancelling simultaneous flows never costs more.
    change = DIFF @ result.x[-24:]
    charge = np.maximum(change, 0) / eta
    discharge = np.maximum(-change, 0) * eta
    change_in_score = fsum(rate * np.maximum(charge - surplus, 0) + (wear - rate) * discharge)
    if not np.isclose(change_in_score, result.fun * scale, rtol=2e-10, atol=2e-8):
        raise AssertionError(f"LP {starts}: normalized physical flows disagree with the LP")
    return baseline, baseline + change_in_score
