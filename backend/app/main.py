# backend/app/main.py
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import create_router
from app.config import Settings
from app.providers.dukascopy import DukascopyProvider
from app.providers.local_file import LocalFileProvider
from app.providers.stooq import StooqProvider
from app.providers.yahoo import YahooProvider
from app.services.resolver import MarketDataResolver
from app.storage.cache import ParquetCacheStore


def create_app(
    resolver: MarketDataResolver | None = None,
    local_provider: LocalFileProvider | None = None,
) -> FastAPI:
    """Build and configure the FastAPI application with CORS, API routes, and health check."""
    settings = Settings.default()
    local = local_provider or LocalFileProvider(settings.local_dir)
    if resolver is None:
        resolver = MarketDataResolver(
            cache=ParquetCacheStore(settings.cache_dir),
            local_provider=local,
            yahoo_provider=YahooProvider(),
            stooq_provider=StooqProvider(timeout_sec=settings.http_timeout_sec),
            dukascopy_provider=DukascopyProvider(timeout_sec=settings.http_timeout_sec),
        )

    app = FastAPI(title="What-If Invest API", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(create_router(resolver, local))

    @app.get("/health")
    def health():
        return {"status": "ok"}

    return app


app = create_app()
