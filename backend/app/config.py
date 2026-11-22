from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    project_root: Path
    data_dir: Path
    cache_dir: Path
    local_dir: Path
    http_timeout_sec: float = 8.0
    cors_origins: tuple[str, ...] = (
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    )

    @classmethod
    def default(cls) -> "Settings":
        project_root = Path(__file__).resolve().parents[2]
        data_dir = project_root / "data"
        return cls(
            project_root=project_root,
            data_dir=data_dir,
            cache_dir=data_dir / "cache",
            local_dir=data_dir / "local",
        )
