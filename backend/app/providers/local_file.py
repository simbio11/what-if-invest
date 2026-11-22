# backend/app/providers/local_file.py
import io
import json
from pathlib import Path
from typing import Literal
import pandas as pd

from app.storage.cache import safe_symbol

TIME_ALIASES = {"timestamp", "datetime", "date", "time"}
OPEN_ALIASES = {"open", "o"}
HIGH_ALIASES = {"high", "h"}
LOW_ALIASES = {"low", "l"}
CLOSE_ALIASES = {"close", "c"}
VOLUME_ALIASES = {"volume", "vol", "v"}


class LocalFileValidationError(ValueError):
    """Raised when an uploaded CSV/Parquet file fails OHLCV schema validation."""


def _find_col(col_map: dict[str, str], aliases: set[str]) -> str | None:
    for normalized, original in col_map.items():
        if normalized in aliases:
            return original
    return None


class LocalFileProvider:
    def __init__(self, local_dir: Path) -> None:
        self.local_dir = local_dir

    def _symbol_dir(self, symbol: str) -> Path:
        return self.local_dir / safe_symbol(symbol.strip().upper())

    def _manifest_path(self, symbol: str) -> Path:
        return self._symbol_dir(symbol) / "manifest.json"

    def save_upload(
        self,
        symbol: str,
        filename: str,
        content: bytes,
        timezone: str,
    ) -> dict:
        ext = Path(filename).suffix.lower()
        if ext not in {".csv", ".parquet"}:
            raise LocalFileValidationError("지원하지 않는 파일 형식입니다. (.csv 또는 .parquet만 지원)")
        if len(content) > 50 * 1024 * 1024:
            raise LocalFileValidationError("파일 크기는 50MB를 초과할 수 없습니다.")

        try:
            raw_df = (
                pd.read_csv(io.BytesIO(content))
                if ext == ".csv"
                else pd.read_parquet(io.BytesIO(content))
            )
        except Exception as exc:
            raise LocalFileValidationError(f"파일을 읽을 수 없습니다: {exc}") from exc

        if raw_df.empty:
            raise LocalFileValidationError("파일에 데이터 행이 없습니다.")

        col_map = {str(c).strip().lower(): str(c) for c in raw_df.columns}
        t_col = _find_col(col_map, TIME_ALIASES)
        o_col = _find_col(col_map, OPEN_ALIASES)
        h_col = _find_col(col_map, HIGH_ALIASES)
        l_col = _find_col(col_map, LOW_ALIASES)
        c_col = _find_col(col_map, CLOSE_ALIASES)
        v_col = _find_col(col_map, VOLUME_ALIASES)

        missing = [
            name
            for name, col in (
                ("date/time", t_col),
                ("open", o_col),
                ("high", h_col),
                ("low", l_col),
                ("close", c_col),
            )
            if col is None
        ]
        if missing:
            raise LocalFileValidationError(f"필수 컬럼이 누락되었습니다: {', '.join(missing)}")

        df = pd.DataFrame(
            {
                "raw_time": raw_df[t_col],
                "open": pd.to_numeric(raw_df[o_col], errors="coerce"),
                "high": pd.to_numeric(raw_df[h_col], errors="coerce"),
                "low": pd.to_numeric(raw_df[l_col], errors="coerce"),
                "close": pd.to_numeric(raw_df[c_col], errors="coerce"),
                "volume": pd.to_numeric(raw_df[v_col], errors="coerce").fillna(0.0) if v_col else 0.0,
            }
        )

        if df[["open", "high", "low", "close"]].isna().any().any():
            raise LocalFileValidationError("OHLC 값에 숫자가 아닌 값이 포함되어 있습니다.")
        if (df[["open", "high", "low", "close"]] <= 0).any().any():
            raise LocalFileValidationError("OHLC 가격은 0보다 커야 합니다.")
        if (df["high"] < df["low"]).any():
            raise LocalFileValidationError("high 값이 low 값보다 작은 행이 존재합니다.")

        # Parse timestamps (support Unix seconds, Unix ms, or ISO datetime strings)
        if pd.api.types.is_numeric_dtype(df["raw_time"]):
            median_val = float(df["raw_time"].median())
            unit = "ms" if median_val > 1e11 else "s"
            parsed_ts = pd.to_datetime(df["raw_time"], unit=unit, utc=True, errors="coerce")
        else:
            try:
                parsed_ts = pd.to_datetime(df["raw_time"], errors="coerce")
                if not pd.api.types.is_datetime64_any_dtype(parsed_ts):
                    parsed_ts = pd.to_datetime(df["raw_time"], utc=True, errors="coerce")
            except (ValueError, TypeError):
                try:
                    parsed_ts = pd.to_datetime(df["raw_time"], utc=True, errors="coerce")
                except (ValueError, TypeError) as exc:
                    raise LocalFileValidationError("날짜/시간 컬럼을 파싱할 수 없는 행이 있습니다.") from exc

            if not pd.api.types.is_datetime64_any_dtype(parsed_ts) or parsed_ts.isna().any():
                raise LocalFileValidationError("날짜/시간 컬럼을 파싱할 수 없는 행이 있습니다.")

            if parsed_ts.dt.tz is None:
                try:
                    parsed_ts = parsed_ts.dt.tz_localize(timezone, nonexistent="shift_forward", ambiguous="infer")
                except Exception:
                    parsed_ts = parsed_ts.dt.tz_localize(timezone, nonexistent="shift_forward", ambiguous=True)
                parsed_ts = parsed_ts.dt.tz_convert("UTC")
            else:
                parsed_ts = parsed_ts.dt.tz_convert("UTC")

        if parsed_ts.isna().any():
            raise LocalFileValidationError("날짜/시간 컬럼을 파싱할 수 없는 행이 있습니다.")

        # Convert via .dt.as_unit("s") because pandas 3.x defaults to datetime64[us] rather than [ns].
        df["time"] = parsed_ts.dt.as_unit("s").astype("int64")
        local_ts = parsed_ts.dt.tz_convert(timezone)
        df["date"] = local_ts.dt.strftime("%Y-%m-%d")
        df = df.sort_values("time").drop_duplicates(subset=["time"], keep="last").reset_index(drop=True)

        granularity: Literal["hourly", "daily"] = "daily"
        if len(df) >= 2:
            median_delta_sec = float(df["time"].diff().dropna().median())
            if median_delta_sec < 12 * 3600:
                granularity = "hourly"

        sym_clean = symbol.strip().upper()
        sym_dir = self._symbol_dir(sym_clean)
        sym_dir.mkdir(parents=True, exist_ok=True)

        if granularity == "hourly":
            out_df = df[["time", "date", "open", "high", "low", "close", "volume"]]
            out_df.to_parquet(sym_dir / "hourly.parquet", index=False)
        else:
            out_df = df[["date", "open", "high", "low", "close", "volume"]].drop_duplicates(
                subset=["date"], keep="last"
            )
            out_df.to_parquet(sym_dir / "daily.parquet", index=False)

        manifest = self._read_manifest(sym_clean) or {"symbol": sym_clean}
        manifest[f"{granularity}_from"] = str(out_df["date"].iloc[0])
        manifest[f"{granularity}_to"] = str(out_df["date"].iloc[-1])
        manifest[f"{granularity}_rows"] = int(len(out_df))
        self._manifest_path(sym_clean).write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

        return {
            "symbol": sym_clean,
            "granularity": granularity,
            "rows_imported": int(len(out_df)),
            "from_date": str(out_df["date"].iloc[0]),
            "to_date": str(out_df["date"].iloc[-1]),
        }

    def _read_manifest(self, symbol: str) -> dict | None:
        path = self._manifest_path(symbol)
        if not path.exists():
            return None
        return json.loads(path.read_text(encoding="utf-8"))

    def load_hourly(self, symbol: str) -> pd.DataFrame | None:
        path = self._symbol_dir(symbol) / "hourly.parquet"
        if not path.exists():
            return None
        return pd.read_parquet(path)

    def load_daily(self, symbol: str) -> pd.DataFrame | None:
        path = self._symbol_dir(symbol) / "daily.parquet"
        if not path.exists():
            return None
        return pd.read_parquet(path)

    def has_local_data(self, symbol: str) -> bool:
        sym_dir = self._symbol_dir(symbol)
        return (sym_dir / "hourly.parquet").exists() or (sym_dir / "daily.parquet").exists()

    def list_local_symbols(self) -> list[str]:
        if not self.local_dir.exists():
            return []
        symbols: list[str] = []
        for entry in sorted(self.local_dir.iterdir()):
            manifest_path = entry / "manifest.json"
            if manifest_path.exists():
                data = json.loads(manifest_path.read_text(encoding="utf-8"))
                if "symbol" in data:
                    symbols.append(str(data["symbol"]))
        return symbols
