"""Extract reference frames from the P9.5 El Colorado videos (deterministic).

Two modes:

  sheets   — build contact sheets (low-res tiles sampled at a fixed rate) for
             manual frame selection. Also the documented regeneration path for
             the sheet PNGs.

  select   — given the commit-worthy manifest
             tools/blender/reference/el_colorado_reference_manifest.json,
             extract the selected frames at full resolution into
             assets/mountains/el-colorado/reference/frames/<source>/<id>.png.

Usage:
  python3 tools/blender/reference/extract_references.py sheets
  python3 tools/blender/reference/extract_references.py select

Sources (both gitignored, local-only):
  assets/mountains/el-colorado/reference/trail_map_app_3d.mp4   (45 s, 392x850)
  assets/mountains/el-colorado/reference/gopro_pinguino_zorros.mp4 (434 s, 1080p)

Sheets land in assets/mountains/el-colorado/reference/frames/sheets/.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
REFERENCE_DIR = os.path.join(REPO_ROOT, "assets", "mountains", "el-colorado", "reference")
FRAMES_DIR = os.path.join(REFERENCE_DIR, "frames")
SHEETS_DIR = os.path.join(FRAMES_DIR, "sheets")
MANIFEST_PATH = os.path.join(REPO_ROOT, "tools", "blender", "reference", "el_colorado_reference_manifest.json")

FFMPEG = "ffmpeg"

# (filename, source id, sampling period s, tile size, sheet grid, split halves)
SOURCES = {
    "app3d": {
        "file": os.path.join(REFERENCE_DIR, "trail_map_app_3d.mp4"),
        "period_s": 3.0,
        "tile": (180, -2),   # portrait video, scale by width
        "grid": (4, 4),
    },
    "gopro": {
        "file": os.path.join(REFERENCE_DIR, "gopro_pinguino_zorros.mp4"),
        "period_s": 4.0,
        "tile": (320, -2),   # landscape 1080p, scale by width
        "grid": (9, 6),
        "half_duration_s": 217.0,  # 434 s total -> two sheets
    },
}


def run(cmd: list[str]) -> None:
    print("+", " ".join(cmd))
    subprocess.run(cmd, check=True)


def build_sheets() -> None:
    os.makedirs(SHEETS_DIR, exist_ok=True)
    for source, cfg in SOURCES.items():
        period = cfg["period_s"]
        w, h = cfg["tile"]
        cols, rows = cfg["grid"]
        if "half_duration_s" in cfg:
            halves = [(0.0, cfg["half_duration_s"]), (cfg["half_duration_s"], None)]
        else:
            halves = [(0.0, None)]
        for index, (start, duration) in enumerate(halves):
            suffix = "" if len(halves) == 1 else f"_part{index + 1}"
            out = os.path.join(SHEETS_DIR, f"{source}_sheet{suffix}.png")
            vf = f"fps=1/{period},scale={w}:{h},tile={cols}x{rows}"
            cmd = [FFMPEG, "-y", "-v", "error"]
            if start > 0:
                cmd += ["-ss", f"{start:.3f}"]
            if duration is not None:
                cmd += ["-t", f"{duration:.3f}"]
            cmd += ["-i", cfg["file"], "-vf", vf, "-frames:v", "1", out]
            run(cmd)
    print(f"[extract] sheets prontos em {SHEETS_DIR}")


def extract_selection() -> None:
    with open(MANIFEST_PATH, encoding="utf-8") as fh:
        manifest = json.load(fh)
    for entry in manifest["references"]:
        source = entry["source"]
        cfg = SOURCES[source]
        out_dir = os.path.join(FRAMES_DIR, source)
        os.makedirs(out_dir, exist_ok=True)
        out = os.path.join(out_dir, f"{entry['id']}.png")
        seconds = entry["seconds"]
        run([FFMPEG, "-y", "-v", "error", "-ss", f"{seconds:.3f}", "-i", cfg["file"],
             "-frames:v", "1", "-q:v", "2", out])
    print(f"[extract] {len(manifest['references'])} frames extraídos em {FRAMES_DIR}")


def main() -> None:
    mode = sys.argv[1] if len(sys.argv) > 1 else "sheets"
    if mode == "sheets":
        build_sheets()
    elif mode == "select":
        extract_selection()
    else:
        raise SystemExit(f"modo desconhecido: {mode} (use 'sheets' ou 'select')")


if __name__ == "__main__":
    main()
