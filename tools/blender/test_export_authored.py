"""Prove the exporter reflects MANUAL .blend edits (P9.5 §40).

Run with system python3 (orchestrates headless Blender):
  python3 tools/blender/test_export_authored.py

Steps: copy the authored .blend to a temp dir, bump one PISTE_06 control
point by +5 m in Z there, export the temp blend with ELC_EXPORT_DIR pointed
at a temp dir, and assert the exported JSON carries the moved point while
the committed public/ JSON does not. Prints ELC_EXPORT_AUTHORED_OK on success.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(os.path.dirname(HERE))
BLEND = os.path.join(REPO_ROOT, "assets", "mountains", "el-colorado", "source", "el_colorado.blend")
PUBLIC_PISTES = os.path.join(REPO_ROOT, "public", "assets", "mountains", "el-colorado", "pistes.json")
BLENDER = os.environ.get("BLENDER", "/Applications/Blender.app/Contents/MacOS/Blender")

MOVE_EXPR = (
    "import bpy;"
    "o = bpy.data.objects['PISTE_06'];"
    "p = o.data.splines[0].points[0];"
    "co = p.co;"
    "p.co = (co.x, co.y, co.z + 5.0, co.w);"
    "bpy.ops.wm.save_mainfile()"
)


def main() -> None:
    tmp = tempfile.mkdtemp(prefix="elc_authored_")
    test_blend = os.path.join(tmp, "author_test.blend")
    export_dir = os.path.join(tmp, "export")
    shutil.copyfile(BLEND, test_blend)

    subprocess.run(
        [BLENDER, "--background", test_blend, "--python-expr", MOVE_EXPR],
        check=True, capture_output=True,
    )
    env = dict(os.environ, ELC_EXPORT_DIR=export_dir)
    subprocess.run(
        [BLENDER, "--background", test_blend, "--python",
         os.path.join(HERE, "export_el_colorado.py")],
        check=True, env=env, capture_output=True,
    )

    with open(os.path.join(export_dir, "pistes.json"), encoding="utf-8") as fh:
        exported = json.load(fh)
    with open(PUBLIC_PISTES, encoding="utf-8") as fh:
        committed = json.load(fh)

    def first_z(doc):
        piste = next(p for p in doc["pistes"] if p["id"] == "PISTE_06")
        return piste["points"][0][2]

    moved_z = first_z(exported)
    committed_z = first_z(committed)
    assert abs(moved_z - (committed_z + 5.0)) < 0.01, (
        f"export não reflete a edição: {moved_z} vs {committed_z + 5.0}"
    )
    shutil.rmtree(tmp, ignore_errors=True)
    print(f"[test] PISTE_06: commitido z={committed_z:.2f} · exportado pós-edição z={moved_z:.2f}")
    print("[test] ELC_EXPORT_AUTHORED_OK")


main()
