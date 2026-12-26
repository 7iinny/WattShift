"""Run real WattShift exports through the classroom CLI. Python 3.9+ and Node 24+."""

import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
MODES = ("cost", "carbon", "blended")


def solve(mode, *options, study=None):
    source = "examples/studio.json" if study is None else "-"
    raw = subprocess.check_output(
        ["node", "scripts/solve.mjs", source, "--objective", mode, *options],
        cwd=ROOT, timeout=30, input=None if study is None else json.dumps(study).encode("utf-8"),
    )
    return json.loads(raw)


def compare(*reports):
    # No project files in the working directory, no site packages and no network.
    with tempfile.TemporaryDirectory() as tmp:
        files = []
        for i, report in enumerate(reports):
            path = Path(tmp, f"课堂 结果{i}.json")
            raw = report if isinstance(report, str) else json.dumps(report, ensure_ascii=False)
            path.write_text(raw, encoding="utf-8-sig")
            files.append(path.name)
        return subprocess.run(
            [sys.executable, "-B", "-S", "-X", "utf8",
             str(ROOT / "examples/compare_objectives.py"), *files],
            cwd=tmp, capture_output=True, encoding="utf-8", timeout=15,
        )


class CompareObjectives(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original = [solve(mode) for mode in MODES]

    def setUp(self):
        self.cost, self.carbon, self.blended = copy.deepcopy(self.original)

    def reject(self, *reports, reason):
        result = compare(*reports)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "")
        self.assertNotIn("Traceback", result.stderr)
        self.assertIn(reason, result.stderr)

    def test_real_day_in_any_order_with_one_carbon_price(self):
        del self.cost["study"]["carbonPrice"]
        self.carbon["study"]["carbonPrice"] = 950
        result = compare(self.carbon, self.blended, self.cost)
        self.assertEqual(result.returncode, 0, result.stderr)
        for text in ("260 CNY/t", "02 11 21", "10 10 14", "04 11 21",
                     "1091.97", "761.77", "1337.62", "1353.74", "1578.04",
                     "+288.01 CNY", "-245.06 kg", "-61.99 kg", "+67.00 kW",
                     "未证明全局最优"):
            self.assertIn(text, result.stdout)
        self.assertEqual(result.stdout.count("<="), 3)

    def test_zero_carbon_price_permits_ties(self):
        free = solve("blended", "--carbon-price", "0")
        result = compare(self.cost, self.carbon, free)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("1091.97 <= 1091.97", result.stdout)

    def test_a_real_tiny_price_gap_survives_formatting_and_comparison(self):
        study = self.cost["study"]
        study["jobs"] = [dict(id="one", name="One", earliest=0, deadline=2, duration=1, power=1)]
        study["scenario"]["battery"]["capacity"] = 0
        study["scenario"]["hours"] = [dict(load=0, pv=0, price=(h+1)*1e-12) for h in range(24)]
        study["intensity"] = [1] + [0] * 23
        study["carbonPrice"] = 0
        reports = [solve(mode, study=study) for mode in MODES]
        result = compare(*reports)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("+1e-12 CNY", result.stdout)
        wrong = copy.deepcopy(reports[1]["solution"]["plans"]["joint"])
        wrong["score"] = wrong["cost"]
        reports[0]["solution"]["plans"]["joint"] = wrong
        self.reject(*reports, reason="cost 不等式不成立")

    def test_invalid_files_and_incomplete_sets(self):
        self.reject(self.cost, self.carbon, reason="RESULT.json")
        self.reject(self.cost, self.carbon, self.cost, reason="重复")
        self.reject(self.cost, self.carbon, self.cost["study"], reason="完整结果")
        self.reject("{", self.carbon, self.blended, reason="课堂 结果0.json")
        self.blended["version"] = True
        self.reject(self.cost, self.carbon, self.blended, reason="v1")

    def test_input_difference_identifies_the_field(self):
        # All four schedules are still feasible. This is a different experiment.
        self.carbon["study"]["parallel"] = 3
        self.reject(self.cost, self.carbon, self.blended, reason="carbon.study.parallel")
        self.carbon["study"]["parallel"] = 2
        self.carbon["study"]["scenario"]["hours"][12]["price"] += 1e-8
        self.reject(self.cost, self.carbon, self.blended,
                    reason="carbon.study.scenario.hours[12].price")

    def test_invalid_price_and_tampered_ledgers(self):
        for value in (None, -1, 1_000_001, True, float("nan")):
            with self.subTest(price=value):
                self.blended["study"]["carbonPrice"] = value
                self.reject(self.cost, self.carbon, self.blended, reason="carbonPrice")
        self.blended["study"]["carbonPrice"] = 260
        self.cost["solution"]["plans"]["joint"]["score"] += 1
        self.reject(self.cost, self.carbon, self.blended, reason="joint score")
        rows = self.carbon["solution"]["plans"]["battery"]["simulation"]["rows"]
        rows[17]["grid"] += 1
        self.reject(self.original[0], self.carbon, self.blended, reason="battery 17:00 grid")

    def test_feasible_accounting_can_still_fail_each_inequality(self):
        # Substitute a different, feasible dispatch. Update the score in the
        # target unit so its ledger balances. Only the cross-run test can fail.
        for target, donor in [(0, 1), (1, 0), (2, 1)]:
            with self.subTest(mode=MODES[target]):
                reports = copy.deepcopy(self.original)
                other = copy.deepcopy(reports[donor]["solution"]["plans"]["joint"])
                price = reports[2]["study"]["carbonPrice"]
                cost, kg = other["cost"], other["emissions"]
                other["score"] = (cost, kg, cost + price * kg / 1000)[target]
                reports[target]["solution"]["plans"]["joint"] = other
                self.reject(*reports, reason=MODES[target] + " 不等式不成立")


if __name__ == "__main__":
    unittest.main()
