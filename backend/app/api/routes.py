# backend/app/api/routes.py
from fastapi import APIRouter, File, Query, UploadFile
from fastapi.responses import JSONResponse

from app.models import (
    BriefingDetailResponse,
    EventsResponse,
    OverviewResponse,
    ReplayBarsResponse,
    SimulateRequest,
    SimulateResponse,
    SymbolSearchResponse,
    SymbolsResponse,
    UploadResponse,
)
from app.providers.local_file import LocalFileProvider, LocalFileValidationError
from app.providers.presets import get_symbol_spec
from app.services.events import get_briefing_detail, get_market_events
from app.services.resolver import InvalidDateRangeError, MarketDataResolver, SymbolNotFoundError
from app.services.simulator import (
    InvalidAllocationError,
    InvalidSimulationParamsError,
    PortfolioSimulator,
)
from app.services.symbol_search import search_popular_symbols


def create_router(resolver: MarketDataResolver, local_provider: LocalFileProvider) -> APIRouter:
    """Create FastAPI router exposing symbol listing, overview, replay bars, upload, and simulation endpoints."""
    router = APIRouter(prefix="/api")
    simulator = PortfolioSimulator(resolver)

    @router.get("/symbols", response_model=SymbolsResponse)
    def get_symbols() -> SymbolsResponse:
        return SymbolsResponse(symbols=resolver.list_symbols())

    @router.get("/symbols/search", response_model=SymbolSearchResponse)
    def search_symbols(q: str = Query(default="")) -> SymbolSearchResponse:
        return SymbolSearchResponse(results=search_popular_symbols(q))

    @router.get("/symbols/{symbol}/overview", response_model=OverviewResponse)
    def get_overview(symbol: str):
        try:
            return resolver.get_overview(symbol)
        except SymbolNotFoundError as exc:
            return JSONResponse(status_code=404, content={"detail": str(exc), "code": "SYMBOL_NOT_FOUND"})

    @router.get("/symbols/{symbol}/replay-bars", response_model=ReplayBarsResponse)
    def get_replay_bars(
        symbol: str,
        start: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$"),
        end: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
        context_days: int = Query(default=60, ge=0, le=250),
        cursor: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
        limit_bars: int = Query(default=1500, ge=6, le=3000),
    ):
        try:
            return resolver.get_replay_bars(
                symbol=symbol,
                start=start,
                end=end,
                context_days=context_days,
                cursor=cursor,
                limit_bars=limit_bars,
            )
        except InvalidDateRangeError as exc:
            return JSONResponse(status_code=400, content={"detail": str(exc), "code": "INVALID_DATE_RANGE"})
        except SymbolNotFoundError as exc:
            return JSONResponse(status_code=404, content={"detail": str(exc), "code": "SYMBOL_NOT_FOUND"})

    @router.post("/symbols/{symbol}/upload", response_model=UploadResponse)
    async def upload_local_data(symbol: str, file: UploadFile = File(...)):
        content = await file.read()
        spec = get_symbol_spec(symbol)
        try:
            meta = local_provider.save_upload(
                symbol=spec.symbol,
                filename=file.filename or "upload.csv",
                content=content,
                timezone=spec.timezone,
            )
            return UploadResponse(**meta)
        except LocalFileValidationError as exc:
            return JSONResponse(status_code=422, content={"detail": str(exc), "code": "INVALID_FILE_SCHEMA"})

    @router.post("/simulate", response_model=SimulateResponse)
    def run_simulation(payload: SimulateRequest):
        try:
            return simulator.simulate(payload)
        except InvalidAllocationError as exc:
            return JSONResponse(status_code=400, content={"detail": str(exc), "code": "INVALID_ALLOCATION"})
        except InvalidSimulationParamsError as exc:
            return JSONResponse(status_code=400, content={"detail": str(exc), "code": "INVALID_SIMULATION_PARAMS"})
        except InvalidDateRangeError as exc:
            return JSONResponse(status_code=400, content={"detail": str(exc), "code": "INVALID_DATE_RANGE"})
        except SymbolNotFoundError as exc:
            return JSONResponse(status_code=404, content={"detail": str(exc), "code": "SYMBOL_NOT_FOUND"})

    @router.get("/events", response_model=EventsResponse)
    def list_market_events(
        start: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
        end: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
        market: str | None = Query(default=None),
    ) -> EventsResponse:
        return EventsResponse(events=get_market_events(start=start, end=end, market=market))

    @router.get("/briefings/{briefing_id}", response_model=BriefingDetailResponse)
    def get_briefing(briefing_id: str):
        detail = get_briefing_detail(briefing_id)
        if detail is None:
            return JSONResponse(status_code=404, content={"detail": "브리핑 보고서를 찾을 수 없습니다.", "code": "NOT_FOUND"})
        return detail

    return router
