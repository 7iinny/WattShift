"""Small examples for the scheduling oracle. Each scenario is run under all three objectives."""

from random import Random


OBJECTIVES = ("cost", "carbon", "blended")


def job(name, earliest, deadline, duration=1, power=2, fixed=None):
    return dict(id=name, name=name, earliest=earliest, deadline=deadline, duration=duration,
                power=power, fixed=fixed)


def example(jobs, periods=(), parallel=1, **overrides):
    battery = dict(capacity=10, power=4, efficiency=0.81, wear=0.02, minSoc=0.1, maxSoc=0.9)
    battery.update(overrides)
    hours = [dict(load=0, pv=0, price=0) for _ in range(24)]
    intensity = [0.0] * 24
    for t, load, pv, price, factor in periods:
        hours[t] = dict(load=load, pv=pv, price=price)
        intensity[t] = factor
    return dict(scenario=dict(hours=hours, battery=battery), intensity=intensity, jobs=jobs,
                parallel=parallel, objective="cost", carbonPrice=500)


def small_cases():
    # The three objectives must choose three different hours for the same 2 kWh.
    yield "three-winners", example([job("a", 0, 3)], [
        (0, 0, 0, 0.20, 0.90), (1, 0, 0, 0.60, 0.05), (2, 0, 0, 0.48, 0.20),
    ], capacity=0)
    # 4 kWh charged and 3.24 kWh delivered for cost or blended. No cycle for carbon.
    yield "conversion", example([job("a", 1, 2, power=3)], [
        (0, 0, 0, 0.20, 0.80), (1, 1, 0, 1.20, 0.10),
    ])
    # Earliest individual starts collide. The first legal tuple is (0, 1, 0, 2).
    yield "fixed-zero", example([
        job("a", 0, 3), job("b", 0, 3, 2), job("c", 0, 4, fixed=0), job("d", 1, 4, fixed=2)
    ], [(0, 1, 5, 1.25, 0.3), (2, 3, 0, 0.80, 0.6)], parallel=2)
    yield "midnight", example([job("a", 21, 24, 2, fixed=22), job("b", 0, 24, 24)], [
        (3, 0, 12, 0.01, 0.3), (23, 5, 0, 1.1, 0.7)
    ], parallel=2, efficiency=1)
    yield "zero-scores", example([job("a", 0, 3), job("b", 0, 3)], power=0)
    yield "frozen-soc", example([job("a", 0, 4)], [
        (0, 0, 4, 0, 0), (2, 5, 0, 1, 1)
    ], minSoc=0.4, maxSoc=0.4)
    yield "free-pv", example([job("a", 8, 12, 2), job("b", 8, 12, 2)], [
        (7, 0, 12, 0.4, 0.8), (8, 2, 0, 1, 0.5), (9, 2, 0, 1, 0.5)
    ], parallel=2, wear=0)
    # At the efficiency floor, the baseline starts allow 4 kWh from PV to deliver 4e-8 kWh.
    yield "four-at-once", example([job(c, 1, 3, power=n + 1) for n, c in enumerate("abcd")],
                                  [(0, 0, 4, 0.5, 0.45), (1, 0, 0, 1, 0.4), (2, 0, 12, 1, 0.4)],
                                  parallel=4, efficiency=1e-8)
    yield "fixed-conflict", example([job("a", 0, 3, fixed=1), job("b", 0, 3, fixed=1)])
    yield "short-window", example([job("a", 0, 3, 2), job("b", 0, 3, 2)])


def random_day(seed):
    rng = Random(seed)
    jobs = []
    for i in range(rng.randint(1, 4)):
        start = rng.randint(0, 17)
        duration = rng.randint(1, 4)
        slack = rng.randint(0, 3)
        fixed = start + rng.randint(0, slack) if rng.random() < 0.25 else None
        jobs.append(job(str(i), start, start + duration + slack, duration, rng.uniform(0.5, 35), fixed))
    periods = [
        (t, rng.uniform(0, 40), rng.uniform(5, 90) if 6 <= t <= 18 else 0,
         rng.choice([0, 0.3, 1.2]) if seed % 2 else rng.uniform(0.1, 1.3), rng.uniform(0, 1))
        for t in range(24)
    ]
    study = example(jobs, periods, parallel=rng.randint(1, 4), capacity=rng.uniform(1, 100),
                    power=rng.uniform(1, 40), efficiency=rng.uniform(0.55, 1),
                    wear=rng.uniform(0, 0.3), minSoc=rng.uniform(0, 0.3), maxSoc=rng.uniform(0.7, 1))
    study["carbonPrice"] = rng.choice([0, 250, 2400])
    return study
