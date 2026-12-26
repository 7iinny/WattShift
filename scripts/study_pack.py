"""Build and verify the bilingual WattShift classroom ZIP with Python 3.9+ and Node.js 24+."""

import csv
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = "WattShift-study.zip"
SUMS = "SHA256SUMS.txt"

# Use exactly the same input template and report generator as the browser.
EXPORTS = """
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { inputsCSV, parseCSV } from './src/core/files.ts'
import { reportHTML } from './src/report.ts'
const {study, solution} = JSON.parse(readFileSync(0,'utf8'))
const {version} = JSON.parse(readFileSync('package.json','utf8'))
const template = inputsCSV(study)
assert.deepEqual(parseCSV(template,study).study,study)
process.stdout.write(JSON.stringify({
  'studio-inputs.csv': template,
  'report-zh.html': reportHTML(study, solution, 'joint', false, version),
  'report-en.html': reportHTML(study, solution, 'joint', true, version),
}))
"""


def require(condition, message):
    if not condition:
        raise ValueError(message)


def run(*args, data=None):
    return subprocess.check_output(args, cwd=ROOT, input=data, timeout=60)


def solve(*options):
    return run("node", "scripts/solve.mjs", "examples/studio.json", *options)


def csv_bytes(data):
    """Use CRLF exactly once per row, including after the last numeric record."""
    return b"".join(line + b"\r\n" for line in data.splitlines())


def check_tables(assets, solution):
    ledger = list(csv.DictReader(assets["studio-joint.csv"].decode().splitlines()))
    require(len(ledger) == 24, "Expected a 24-hour ledger")
    rows = solution["plans"]["joint"]["simulation"]["rows"]
    for h, record in enumerate(ledger):
        require(int(record["hour"]) == h, f"Ledger hour {h} out of order")
        for column, field in (("load_kw", "load"), ("grid_kw", "grid"), ("cost_cny", "cost"),
                              ("charge_kw", "charge"), ("discharge_kw", "discharge"),
                              ("soc_end_fraction", "soc")):
            require(float(record[column]) == rows[h][field], f"Ledger hour {h} differs at {column}")

    scan = list(csv.DictReader(assets["studio-starts.csv"].decode().splitlines()))
    require(len(scan) == 24 * len(solution["byStart"]), "Start scan has missing rows")
    for index, record in enumerate(scan):
        job, h = divmod(index, 24)
        candidate = solution["byStart"][job][h]
        require(int(record["job_number"]) == job + 1 and int(record["start_hour"]) == h
                and int(record["feasible"]) == int(candidate is not None),
                f"Invalid scan for job {job + 1}, hour {h}")
        if candidate:
            require(float(record["score"]) == candidate["score"], "Conditional score differs")


def classroom_files():
    assets = {
        "README.md": (ROOT / "docs/study-pack.md").read_bytes(),
        "LICENSE": (ROOT / "LICENSE").read_bytes(),
        "WattShift.ipynb": (ROOT / "examples/WattShift.ipynb").read_bytes(),
        "check_day.py": (ROOT / "examples/check_day.py").read_bytes(),
        "compare_objectives.py": (ROOT / "examples/compare_objectives.py").read_bytes(),
        "studio.json": (ROOT / "examples/studio.json").read_bytes(),
    }
    notebook = json.loads(assets["WattShift.ipynb"])
    code = [c for c in notebook["cells"] if c["cell_type"] == "code"]
    require(code and notebook["nbformat"] == 4, "Expected a runnable notebook")
    for cell in code:
        compile("".join(cell["source"]), "WattShift.ipynb", "exec")
        require(all(o["output_type"] != "error" for o in cell["outputs"]), "Notebook contains errors")

    # Verify the full result files and the rounded values quoted in the course notes.
    study = json.loads(assets["studio.json"])
    for objective, name, expected in (
        ("cost", "studio-result.json", ([2, 11, 21], 1091.97, 1006.82, 120)),
        ("carbon", "studio-carbon.json", ([10, 10, 14], 1379.98, 761.77, 135)),
        ("blended", "studio-blended.json", ([4, 11, 21], 1091.97, 944.84, 187)),
    ):
        data = solve() if objective == "cost" else solve("--objective", objective)
        result = json.loads(data)
        require(result["study"] == dict(study, objective=objective), f"Unexpected {name} inputs")
        run(sys.executable, "-X", "utf8", "examples/check_day.py", data=data)
        joint = result["solution"]["plans"]["joint"]
        values = (joint["starts"], round(joint["cost"], 2), round(joint["emissions"], 2), joint["peak"])
        require(values == expected, f"{name} differs from the guide. Check its worked example.")
        assets[name] = data

    data = assets["studio-result.json"]
    solution = json.loads(data)["solution"]
    require((solution["feasible"], solution["combinations"]) == (794, 810), "Check Studio counts")
    extra = json.loads(run("node", "--input-type=module", "--eval", EXPORTS, data=data))
    for language in ("zh", "en"):
        name = f"report-{language}.html"
        report = extra[name]
        require(report.count("data-hour=") == 24 and "<script" not in report.lower(),
                f"Expected a standalone 24-hour report in {name}")
        assets[name] = report.encode("utf-8")
    assets["studio-inputs.csv"] = csv_bytes(extra["studio-inputs.csv"].encode("utf-8"))
    assets["studio-joint.csv"] = csv_bytes(solve("--plan", "joint", "--csv"))
    assets["studio-starts.csv"] = csv_bytes(solve("--scan"))
    check_tables(assets, solution)

    # The other two jobs are folded into the base load of this one-job, fixed-start profile.
    replay = solve("--plan", "joint", "--replay", "1")
    profile = json.loads(replay)
    require(profile["wattshift"] == {"transfer": "replay", "jobCount": 3}, "Expected a replay")
    rerun = json.loads(run("node", "scripts/solve.mjs", "-", data=replay))
    original = solution["plans"]["joint"]["simulation"]["rows"]
    require(rerun["solution"]["plans"]["joint"]["simulation"]["rows"] == original,
            "The replay does not recover all 24 joint hours")
    assets["studio-replay.json"] = replay
    return assets


def build(release):
    html = release / "WattShift.html"
    if not html.is_file():
        raise SystemExit("Missing release/WattShift.html. Run pnpm build first.")
    app = html.read_bytes()
    require(b'<script type="module">' in app and b'id="licenses"' in app
            and b'src="./assets/' not in app and b'href="./assets/' not in app,
            "Expected a self-contained WattShift build with licenses")
    assets = classroom_files()
    assets[html.name] = app
    # Stage on the same filesystem. Never replace a published file during verification.
    with TemporaryDirectory(dir=release) as folder:
        # Exercise the exact command in README.md in an isolated folder. Imports must
        # work with only the two bundled Python scripts, without the source checkout.
        results = ["studio-result.json", "studio-carbon.json", "studio-blended.json"]
        for name in ["check_day.py", "compare_objectives.py", *results]:
            (Path(folder) / name).write_bytes(assets[name])
        subprocess.run(
            [sys.executable, "-X", "utf8", "-B", "compare_objectives.py", *results],
            cwd=folder, check=True, stdout=subprocess.PIPE, timeout=30,
        )
        bundle = Path(folder) / ARCHIVE
        with ZipFile(bundle, "w") as archive:
            for name, data in sorted(assets.items()):
                info = ZipInfo("WattShift/" + name, (1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, data, ZIP_DEFLATED, compresslevel=9)
        with ZipFile(bundle) as archive:
            for name, data in assets.items():
                require(archive.read("WattShift/" + name) == data, f"ZIP mismatch for {name}")
        sums = Path(folder) / SUMS
        digests = [(html.name, sha256(app).hexdigest()), (ARCHIVE, sha256(bundle.read_bytes()).hexdigest())]
        sums.write_bytes("".join(f"{digest}  {name}\n" for name, digest in digests).encode("ascii"))
        require(html.read_bytes() == app, "The HTML changed during packaging. Run the packer again.")
        bundle.replace(release / ARCHIVE)
        sums.replace(release / SUMS)
    print(f"Verified {len(assets)} files. Created release/{ARCHIVE} and release/{SUMS}.")


if __name__ == "__main__":
    build(ROOT / "release")
