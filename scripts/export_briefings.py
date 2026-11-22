# scripts/export_briefings.py
"""Parse dated stock briefing markdown files from C:\\Simbio\\_생활\\보고서\\주식 브리핑 into JSON for backend & Worker."""
import json
import re
from pathlib import Path
from urllib.parse import quote

VAULT_ROOT = Path(r"C:\Simbio")
BRIEFING_DIR = VAULT_ROOT / "_생활" / "보고서" / "주식 브리핑"
PROJECT_ROOT = Path(__file__).resolve().parents[1]
OUT_PATHS = [
    PROJECT_ROOT / "frontend" / "public" / "seed-data" / "briefings.json",
    PROJECT_ROOT / "backend" / "app" / "data" / "briefings.json",
]


def clean_md_inline(text: str) -> str:
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"\*(.+?)\*", r"\1", text)
    text = re.sub(r"`(.+?)`", r"\1", text)
    text = re.sub(r"\[\[([^\]|]+)\|([^\]]+)\]\]", r"\2", text)
    text = re.sub(r"\[\[([^\]]+)\]\]", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def extract_one_liner(body: str) -> str:
    lines = body.splitlines()
    # Priority 1: > [!quote] callout block (오늘의 한 줄 / 오늘 밤 미장의 키워드)
    for i, line in enumerate(lines):
        if re.search(r">\s*\[!quote\]", line, re.IGNORECASE):
            collected: list[str] = []
            for j in range(i + 1, min(len(lines), i + 10)):
                nxt = lines[j].strip()
                if not nxt.startswith(">"):
                    break
                content = nxt.lstrip(">").strip()
                if content:
                    collected.append(content)
            if collected:
                return clean_md_inline(" ".join(collected))

    # Priority 2: any > quote line near the top with meaningful Korean text
    for line in lines[:40]:
        s = line.strip()
        if s.startswith(">") and "[!" not in s and len(s) > 20:
            cleaned = clean_md_inline(s.lstrip(">").strip())
            if cleaned and "수치 기준 안내" not in cleaned:
                return cleaned

    # Priority 3: first non-heading non-table paragraph
    for line in lines[:50]:
        s = line.strip()
        if (
            s
            and not s.startswith("#")
            and not s.startswith("|")
            and not s.startswith("---")
            and not s.startswith("```")
            and not s.startswith(">")
            and len(s) > 20
        ):
            return clean_md_inline(s)

    return ""


def strip_frontmatter(text: str) -> str:
    if text.startswith("---"):
        parts = text.split("---", 2)
        if len(parts) == 3:
            return parts[2].lstrip("\r\n")
    return text


def infer_impact(summary: str, body: str) -> str:
    sample = f"{summary} {body[:1200]}"
    if any(k in sample for k in ("폭락", "서킷브레이커", "패닉", "6거래일 연속 하락", "급락")):
        return "crash"
    if any(k in sample for k in ("무력 충돌", "전쟁", "악재", "위기", "공포", "쇼크", "관세")):
        return "crisis"
    if any(k in sample for k in ("급등", "신고가", "랠리", "강세", "반등", "호재", "돌파")):
        return "bull"
    return "macro"


def build_excerpt(body: str) -> str:
    # Remove Obsidian custom-frames / iframe blocks and keep clean readable top ~32 lines
    cleaned = re.sub(r"```custom-frames[\s\S]*?```", "", body)
    cleaned = re.sub(r"!\[\[[^\]]+\]\]", "", cleaned)
    lines = [ln.rstrip() for ln in cleaned.splitlines()]
    out: list[str] = []
    for ln in lines:
        if ln.strip() == "" and (not out or out[-1] == ""):
            continue
        out.append(ln)
        if len(out) >= 42:
            break
    return "\n".join(out).strip()


def export_briefings() -> None:
    if not BRIEFING_DIR.exists():
        print(f"Briefing folder not found: {BRIEFING_DIR}")
        return

    records: list[dict] = []
    for md in sorted(BRIEFING_DIR.rglob("*.md")):
        m = re.search(r"(20\d{2}-\d{2}-\d{2})", md.name)
        if not m:
            continue
        if md.name.startswith("_"):
            continue
        date_str = m.group(1)
        raw = md.read_text(encoding="utf-8", errors="replace")
        body = strip_frontmatter(raw)
        one_liner = extract_one_liner(body)
        if not one_liner:
            continue

        is_preview = "미장 프리뷰" in md.name or "프리뷰" in md.name
        kind = "preview" if is_preview else "morning"
        prefix = "🌙 미장 프리뷰" if is_preview else "📈 주식 브리핑"
        market = "US" if is_preview else "GLOBAL"

        rel_vault = md.relative_to(VAULT_ROOT).as_posix()
        rel_no_ext = rel_vault[:-3] if rel_vault.endswith(".md") else rel_vault
        obsidian_uri = f"obsidian://open?vault=Simbio&file={quote(rel_no_ext, safe='')}"

        records.append(
            {
                "id": f"{date_str}-{kind}",
                "date": date_str,
                "kind": kind,
                "title": f"{prefix} ({date_str})",
                "summary": one_liner,
                "impact": infer_impact(one_liner, body),
                "market": market,
                "source_type": "briefing",
                "obsidian_uri": obsidian_uri,
                "rel_path": rel_vault,
                "excerpt": build_excerpt(body),
            }
        )

    # Sort by date ascending, with morning briefing before US preview on the same day
    records.sort(key=lambda r: (r["date"], 0 if r["kind"] == "morning" else 1))

    for out_path in OUT_PATHS:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(records, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"Wrote {out_path} ({len(records)} briefings, {out_path.stat().st_size / 1024:.1f} KB)")

    if records:
        print("Sample first:", records[0]["date"], "|", records[0]["title"], "|", records[0]["summary"][:80])
        print("Sample last :", records[-1]["date"], "|", records[-1]["title"], "|", records[-1]["summary"][:80])


if __name__ == "__main__":
    export_briefings()
