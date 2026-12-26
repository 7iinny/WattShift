"""Test the two-ledger checker, including both projects' real command-line exports."""

import csv
from io import StringIO
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
LAB = Path(os.environ.get("ENERGY_STORAGE_LAB", ROOT.parent / "EnergyStorageLab")).resolve()
LAB_CLI = LAB / "scripts" / "run.mjs"
SCRIPT = ROOT / "examples" / "check_replay.py"


def run_checker(ws, lab, *options):
    with tempfile.TemporaryDirectory() as tmp:
        first = Path(tmp) / "WattShift-joint.csv"
        second = Path(tmp) / "eslab-wattshift-3.csv"
        first.write_bytes(ws)
        second.write_bytes(lab)
        return subprocess.run(
            [sys.executable, "-X", "utf8", str(SCRIPT), first, second, *options],
            cwd=tmp, capture_output=True, encoding="utf-8", timeout=10,
        )


def sample():
    """One stationary battery. Columns in their actual download order."""
    ws = "hour,base_kw,job_1_kw,jobs_kw,load_kw,pv_kw,grid_kw,charge_kw,discharge_kw," \
         "curtailed_kw,energy_end_kwh,soc_end_fraction,loss_kwh,price_cny_kwh," \
         "kg_co2e_per_kwh,grid_kg_co2e,bill_cny,wear_cny,cost_cny\n"
    lab = "hour,load_kw,pv_kw,price,grid_kw,charge_kw,discharge_kw,end_kwh," \
          "end_soc_fraction,curtailed_kw,loss_kwh,cost_cny\n"
    for h in range(24):
        ws += f"{h},80,20,20,100,10,90,0,0,0,50,0.5,0,0.2,0.5,45,18,0,18\n"
        lab += f"{h},100,10,0.2,90,0,0,50,0.5,0,0,18\n"
    return ws.encode(), lab.encode()


def changed(data, edits):
    rows = list(csv.reader(StringIO(data.decode("utf-8-sig"))))
    for h, column, text in edits:
        rows[h + 1][rows[0].index(column)] = text
    buf = StringIO()
    csv.writer(buf).writerows(rows)
    return buf.getvalue().encode("utf-8-sig")


class FileChecks(unittest.TestCase):
    def test_all_eleven_values_and_first_mismatch(self):
        ws, lab = sample()
        fields = lab.splitlines()[0].decode().split(",")[1:]
        for field in fields:
            with self.subTest(field=field):
                wrong = changed(lab, [(20, "grid_kw", "500"), (6, field, "0.17")])
                result = run_checker(ws, wrong)
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertIn("06:00–07:00", result.stdout)
                self.assertIn(field, result.stdout)
                self.assertNotIn("20:00", result.stdout)

    def test_absolute_limit_is_strict(self):
        ws, lab = sample()
        for text, expected in (("90.000000000999", 0), ("90.000000001", 1), ("89.999999999", 1)):
            with self.subTest(value=text):
                result = run_checker(ws, changed(lab, [(0, "grid_kw", text)]))
                self.assertEqual(result.returncode, expected, result.stderr)

    def test_bad_inputs_explain_what_to_fix(self):
        ws, lab = sample()
        cases = [
            (lab, ws, "First file"),
            (ws, b'{"version":1,"lab":{}}', "Results CSV"),
            (ws, lab.replace(b"price,", b"price,price,"), "Results CSV"),
            (ws, b"\n".join(lab.splitlines()[:-1]), "24 hourly rows"),
            (ws, changed(lab, [(2, "hour", "3")]), "02:00"),
            (ws, changed(lab, [(3, "cost_cny", "NaN")]), "finite number"),
            (changed(ws, [(1, "energy_end_kwh", "")]), lab, "energy_end_kwh"),
            (ws, lab.replace(b",0,0,18\n", b",0,18\n", 1), "column count"),
        ]
        for a, b, expected in cases:
            with self.subTest(message=expected):
                result = run_checker(a, b)
                self.assertEqual(result.returncode, 2)
                self.assertIn(expected, result.stderr)
                self.assertNotIn("Traceback", result.stderr)

    def test_utf16_redirection_and_column_order(self):
        ws, lab = sample()
        reordered = "\r\n".join(",".join(reversed(row.split(",")))
                                for row in lab.decode().splitlines())
        result = run_checker(ws, reordered.encode("utf-16"), "--hour", "23")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("23:00–24:00", result.stdout)
        self.assertIn("432.00 CNY", result.stdout)


def cli(*args, data=None):
    return subprocess.check_output(["node", *args], cwd=ROOT, input=data, timeout=30)


def pair(preset, plan, job=1, include_task=True):
    command = ("scripts/solve.mjs", "--preset", preset, "--plan", plan)
    ws = cli(*command, "--csv")
    profile = cli(*command, "--replay", str(job))
    strategy = "baseline" if plan in ("immediate", "shift") else "optimal"
    options = ["--wattshift"] if include_task else []
    lab = cli(LAB_CLI, "-", *options, "--strategy", strategy, "--csv", data=profile)
    return ws, lab


@unittest.skipUnless(LAB_CLI.is_file(), "Set ENERGY_STORAGE_LAB to the local EnergyStorageLab checkout")
class RealExports(unittest.TestCase):
    def test_studio_and_park(self):
        for site, plan, job, cost in (
            ("studio", "immediate", 1, "1318.27"),
            ("studio", "shift", 2, "1263.53"),
            ("studio", "battery", 3, "1117.13"),
            ("studio", "joint", 2, "1091.97"),
            ("park", "joint", 1, "918.51"),
        ):
            with self.subTest(site=site, plan=plan):
                ws, lab = pair(site, plan, job)
                # The browser downloads add the UTF-8 BOM and omit the CLI's final newline.
                for a, b in ((ws, lab), tuple(b"\xef\xbb\xbf" + f.rstrip() for f in (ws, lab))):
                    result = run_checker(a, b, "--hour", "17")
                    self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
                    self.assertIn("264", result.stdout)
                    self.assertIn(cost + " CNY", result.stdout)

    def test_carbon_and_cost_dispatch_differ(self):
        result = run_checker(*pair("cluster", "joint"))
        self.assertEqual(result.returncode, 1, result.stderr)
        for fragment in ("00:00–01:00", "grid_kw", "WattShift 138", "EnergyStorageLab 218", "carbon"):
            self.assertIn(fragment, result.stdout)

    def test_microgrid_page_omits_the_retained_job(self):
        result = run_checker(*pair("studio", "shift", include_task=False))
        self.assertEqual(result.returncode, 1)
        self.assertIn("02:00–03:00", result.stdout)
        self.assertIn("load_kw", result.stdout)


if __name__ == "__main__":
    unittest.main()
