"""Apply the lab1 frontend patch to a verified ui9 package."""
import argparse
from hashlib import file_digest, sha256
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile


HERE = Path(__file__).resolve().parent
BASE_SHA256 = {
    "97fb6e1575ee12c8b15defb48201d3141bc35f70106096461896acef781bc959",  # Original ui9 release
    "231531ba01b4207a3efb1eda79aab6338c7bfd55305c8037911590cfc26a800a",  # Corrected versionName
}
PATCHED = ("index.html", "js/app.js")
STYLES = ("todo-workflow.css", "todo-workflow-bright.css")


def prepare(base, assets, *, web=False):
    with base.open("rb") as data:
        if file_digest(data, "sha256").hexdigest() not in BASE_SHA256:
            raise ValueError("The base APK must match the recorded ui9 SHA-256")

    with ZipFile(base) as archive, TemporaryDirectory(prefix="todaytodo-lab1-") as path:
        stage = Path(path)
        for name in PATCHED:
            target = stage / "assets" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(archive.read(f"assets/{name}").replace(b"\r\n", b"\n"))
        subprocess.run(
            ["git", "-c", "core.autocrlf=false", "apply", "--whitespace=nowarn", str(HERE / "workflow.patch")],
            cwd=stage, check=True,
        )
        script = stage / "assets/js/app.js"
        script.write_bytes(script.read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n"))
        for name in STYLES:
            shutil.copyfile(HERE / "styles" / name, stage / "assets" / name)
        for line in (HERE / "assets.sha256").read_text(encoding="utf-8").splitlines():
            digest, relative = line.split(maxsplit=1)
            if sha256((stage / relative).read_bytes()).hexdigest() != digest:
                raise ValueError(f"Rebuilt asset differs from lab1: {relative}")

        if web:
            deployed = {f"assets/{name}" for name in (*PATCHED, *STYLES)}
            for member in archive.infolist():
                if (member.filename.startswith("assets/") and member.filename not in deployed
                        and not member.filename.endswith(".onnx")):
                    archive.extract(member, stage)
        shutil.copytree(stage / "assets", assets, dirs_exist_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("base", type=Path)
    parser.add_argument("--output", type=Path, default=HERE / "assets")
    parser.add_argument("--web", action="store_true", help="Also export the static assets used in browser tests")
    args = parser.parse_args()
    prepare(args.base, args.output, web=args.web)
