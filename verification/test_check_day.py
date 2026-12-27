"""Exercise the standard-library checker through its command line, including bad ledgers."""

import copy
import json
import math
from pathlib import Path
import subprocess
import sys
import unittest


ROOT = Path(__file__).resolve().parents[1]


def solve(mode):
    return json.loads(subprocess.check_output(
        ["node", "scripts/solve.mjs", "examples/studio.json", "--objective", mode],
        cwd=ROOT, timeout=30,
    ))


def check(payload):
    return subprocess.run(
        [sys.executable, "-X", "utf8", "examples/check_day.py", "--rows", "joint"],
        cwd=ROOT, input=json.dumps(payload), capture_output=True, encoding="utf-8", timeout=10,
    )


class CheckDay(unittest.TestCase):
    def test_valid_ledgers(self):
        for mode in ("cost", "carbon", "blended"):
            with self.subTest(mode=mode):
                result = check(solve(mode))
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout.count("619.0000"), 4)
                self.assertEqual(result.stdout.count(":00 "), 24)

    def test_untrusted_results(self):
        clean = solve("cost")
        plan = ("solution", "plans", "joint")
        simulation = (*plan, "simulation")
        rows = (*simulation, "rows")
        changes = [
            (("study", "parallel"), 0, "并行上限"),
            (("study", "jobs", 0, "fixed"), 3, "固定开工"),
            (("study", "jobs", 0, "deadline"), 5, "时间窗口"),
            ((*plan, "jobLoad", 12), 0, "12:00 jobLoad"),
            ((*rows, 4, "hour"), 5, "04:00 时段"),
            ((*rows, 0, "discharge"), 1, "00:00 同时充电"),
            ((*rows, 0, "energy"), 80, "00:00 energy"),
            ((*rows, 17, "grid"), 56, "17:00 grid"),
            ((*rows, 17, "cost"), 70.4, "17:00 cost"),
            ((*rows, 17, "loss"), float("nan"), "17:00 loss"),
            ((*simulation, "summary", "bill"), 0, "summary.bill"),
            ((*plan, "emissions"), 0, "joint emissions"),
            ((*plan, "score"), 0, "joint score"),
        ]
        for path, value, error in changes:
            with self.subTest(path=path):
                data = copy.deepcopy(clean)
                target = data
                for part in path[:-1]:
                    target = target[part]
                target[path[-1]] = value
                result = check(data)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(error, result.stderr)

    def test_efficiency_floor_even_if_storage_is_idle(self):
        study = json.loads((ROOT / "examples" / "park.json").read_bytes())
        study["scenario"]["battery"].update(capacity=0, power=0, efficiency=1e-8)
        result = json.loads(subprocess.check_output(
            ["node", "scripts/solve.mjs", "-"], cwd=ROOT, timeout=30,
            input=json.dumps(study).encode("utf-8"),
        ))
        checked = check(result)
        self.assertEqual(checked.returncode, 0, checked.stderr)
        for bad in (0, math.nextafter(1e-8, 0), math.nextafter(1.0, 2.0)):
            with self.subTest(efficiency=bad):
                result["study"]["scenario"]["battery"]["efficiency"] = bad
                checked = check(result)
                self.assertNotEqual(checked.returncode, 0)
                self.assertIn("往返效率", checked.stderr)

    def test_capped_result_requires_v2_and_joint_only_enforcement(self):
        study = json.loads((ROOT / "examples" / "studio.json").read_bytes())
        study.update(version=2, importCaps=[140] * 24)
        data = json.loads(subprocess.check_output(
            ["node", "scripts/solve.mjs", "-"], cwd=ROOT, timeout=30,
            input=json.dumps(study).encode("utf-8"),
        ))
        self.assertEqual(data["version"], 2)
        self.assertEqual(check(data).returncode, 0)
        for path, edit in [
            (("version",), 1),
            (("study", "importCaps"), [0] * 24),
            (("solution", "plans", "immediate", "importCapsApplied"), True),
            (("solution", "plans", "joint", "importCapsApplied"), False),
        ]:
            with self.subTest(path=path):
                changed = copy.deepcopy(data)
                target = changed
                for key in path[:-1]:
                    target = target[key]
                target[path[-1]] = edit
                self.assertNotEqual(check(changed).returncode, 0)

    def test_input_instead_of_result(self):
        study = json.loads((ROOT / "examples" / "studio.json").read_bytes())
        result = check(study)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("solution", result.stderr)


if __name__ == "__main__":
    unittest.main()
