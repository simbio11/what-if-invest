# scripts/export_seed_data.py
"""Export cached daily Parquet files into compact columnar JSON assets for Cloudflare Workers."""
import json
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
DAILY_DIR = ROOT / "data" / "cache" / "daily"
OUT_DIR = ROOT / "frontend" / "public" / "seed-data"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def export_all() -> None:
    manifest: list[dict] = []
    for path in sorted(DAILY_DIR.glob("*.parquet")):
        df = pd.read_parquet(path).sort_values("date").drop_duplicates(subset=["date"], keep="last")
        if df.empty:
            continue
        payload = {
            "d": df["date"].astype(str).tolist(),
            "o": [round(float(x), 4) for x in df["open"].tolist()],
            "h": [round(float(x), 4) for x in df["high"].tolist()],
            "l": [round(float(x), 4) for x in df["low"].tolist()],
            "c": [round(float(x), 4) for x in df["close"].tolist()],
            "v": [round(float(x), 1) for x in df["volume"].fillna(0).tolist()],
        }
        out_path = OUT_DIR / f"{path.stem}.json"
        out_path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
        size_kb = out_path.stat().st_size / 1024
        manifest.append(
            {
                "slug": path.stem,
                "rows": len(df),
                "min_date": payload["d"][0],
                "max_date": payload["d"][-1],
                "size_kb": round(size_kb, 1),
            }
        )
        print(f"Exported {out_path.name:20s} rows={len(df):6d} ({payload['d'][0]}~{payload['d'][-1]}) {size_kb:7.1f} KB")

    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


if __name__ == "__main__":
    export_all()
