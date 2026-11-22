from pathlib import Path
import pandas as pd
from fastapi.testclient import TestClient

from app.main import create_app
from app.providers.local_file import LocalFileProvider
from app.services.resolver import MarketDataResolver
from app.storage.cache import ParquetCacheStore


class FakeYahoo:
    def fetch_daily(self, sym: str, start_date=None) -> pd.DataFrame:
        if sym == "BAD_TICKER":
            return pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])
        return pd.DataFrame(
            {
                "date": ["2024-01-02", "2024-01-03", "2024-01-04"],
                "open": [100.0, 102.0, 104.0],
                "high": [103.0, 105.0, 107.0],
                "low": [99.0, 101.0, 103.0],
                "close": [102.0, 104.0, 106.0],
                "volume": [1000.0, 1100.0, 1200.0],
            }
        )

    def fetch_hourly_recent(self, sym: str, timezone: str) -> pd.DataFrame:
        return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])


class FakeEmptyProvider:
    def fetch_daily(self, *args, **kwargs):
        return pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])

    def fetch_hourly_year(self, *args, **kwargs):
        return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])


def _build_client(tmp_path: Path) -> TestClient:
    local = LocalFileProvider(tmp_path / "local")
    resolver = MarketDataResolver(
        cache=ParquetCacheStore(tmp_path / "cache"),
        local_provider=local,
        yahoo_provider=FakeYahoo(),
        stooq_provider=FakeEmptyProvider(),
        dukascopy_provider=FakeEmptyProvider(),
    )
    app = create_app(resolver=resolver, local_provider=local)
    return TestClient(app)


def test_symbols_overview_and_replay_endpoints(tmp_path: Path):
    client = _build_client(tmp_path)

    r_sym = client.get("/api/symbols")
    assert r_sym.status_code == 200
    symbols = [s["symbol"] for s in r_sym.json()["symbols"]]
    assert "^GSPC" in symbols and "^KS11" in symbols

    r_ov = client.get("/api/symbols/^GSPC/overview")
    assert r_ov.status_code == 200
    ov = r_ov.json()
    assert ov["min_date"] == "2024-01-02"
    assert len(ov["bars"]) == 3

    r_rep = client.get("/api/symbols/^GSPC/replay-bars", params={"start": "2024-01-03", "context_days": 1})
    assert r_rep.status_code == 200
    rep = r_rep.json()
    assert len(rep["bars"]) == 18
    assert rep["replay_start_time"] == rep["bars"][6]["time"]


def test_api_error_codes_and_upload(tmp_path: Path):
    client = _build_client(tmp_path)

    r_404 = client.get("/api/symbols/BAD_TICKER/overview")
    assert r_404.status_code == 404
    assert r_404.json()["code"] == "SYMBOL_NOT_FOUND"

    r_400 = client.get("/api/symbols/^GSPC/replay-bars", params={"start": "2024-01-04", "end": "2024-01-02"})
    assert r_400.status_code == 400
    assert r_400.json()["code"] == "INVALID_DATE_RANGE"

    bad_csv = b"date,open\n2024-01-02,100\n"
    r_422 = client.post(
        "/api/symbols/^GSPC/upload",
        files={"file": ("bad.csv", bad_csv, "text/csv")},
    )
    assert r_422.status_code == 422
    assert r_422.json()["code"] == "INVALID_FILE_SCHEMA"

    good_csv = (
        b"datetime,open,high,low,close,volume\n"
        b"2024-01-03 09:30:00,102,105,101,103,50\n"
        b"2024-01-03 10:30:00,103,106,102,104,60\n"
    )
    r_ok = client.post(
        "/api/symbols/^GSPC/upload",
        files={"file": ("good.csv", good_csv, "text/csv")},
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["granularity"] == "hourly"
    assert r_ok.json()["rows_imported"] == 2


def test_health_and_replay_not_found(tmp_path: Path):
    client = _build_client(tmp_path)

    r_health = client.get("/health")
    assert r_health.status_code == 200
    assert r_health.json() == {"status": "ok"}

    r_404 = client.get("/api/symbols/BAD_TICKER/replay-bars", params={"start": "2024-01-03"})
    assert r_404.status_code == 404
    assert r_404.json()["code"] == "SYMBOL_NOT_FOUND"


def test_simulate_endpoint_success_and_error_codes(tmp_path: Path):
    client = _build_client(tmp_path)

    r_ok = client.post(
        "/api/simulate",
        json={
            "allocations": [{"symbol": "^GSPC", "weight": 1.0}],
            "start_date": "2024-01-02",
            "end_date": "2024-01-04",
            "currency": "KRW",
            "initial_capital": 1000000,
            "recurring_amount": 500000,
            "frequency": "daily",
            "strategy": "dca",
        },
    )
    assert r_ok.status_code == 200
    body = r_ok.json()
    assert body["currency"] == "KRW"
    assert len(body["comparisons"]) == 4
    assert body["selected"]["summary"]["strategy"] == "dca"
    assert body["selected"]["ending"]["grade"] in {"S", "A", "B", "C", "D"}
    assert len(body["selected"]["timeline"]) == 3
    assert len(body["selected"]["trades"]) == 3

    r_bad_weight = client.post(
        "/api/simulate",
        json={
            "allocations": [{"symbol": "^GSPC", "weight": 0.4}],
            "start_date": "2024-01-02",
            "end_date": "2024-01-04",
        },
    )
    assert r_bad_weight.status_code == 400
    assert r_bad_weight.json()["code"] == "INVALID_ALLOCATION"

    r_bad_params = client.post(
        "/api/simulate",
        json={
            "allocations": [{"symbol": "^GSPC", "weight": 1.0}],
            "start_date": "2024-01-02",
            "end_date": "2024-01-04",
            "initial_capital": 0,
            "recurring_amount": 0,
        },
    )
    assert r_bad_params.status_code == 400
    assert r_bad_params.json()["code"] == "INVALID_SIMULATION_PARAMS"

    r_bad_dates = client.post(
        "/api/simulate",
        json={
            "allocations": [{"symbol": "^GSPC", "weight": 1.0}],
            "start_date": "2024-01-04",
            "end_date": "2024-01-02",
        },
    )
    assert r_bad_dates.status_code == 400
    assert r_bad_dates.json()["code"] == "INVALID_DATE_RANGE"

    r_not_found = client.post(
        "/api/simulate",
        json={
            "allocations": [{"symbol": "BAD_TICKER", "weight": 1.0}],
            "start_date": "2024-01-02",
            "end_date": "2024-01-04",
        },
    )
    assert r_not_found.status_code == 404
    assert r_not_found.json()["code"] == "SYMBOL_NOT_FOUND"


def test_events_endpoint_filtering(tmp_path: Path):
    client = _build_client(tmp_path)
    r = client.get("/api/events", params={"start": "2008-09-01", "end": "2009-03-31", "market": "US"})
    assert r.status_code == 200
    events = r.json()["events"]
    assert len(events) >= 3
    assert any(e["date"] == "2008-09-15" for e in events)
    assert all(e["market"] in {"US", "GLOBAL"} for e in events)
