"""从 gh-pages 读回上一次发布的行情文件（CI 里用来累积历史与保留未抓到的卡）。"""
import json
import os
import urllib.request

DEFAULT_REPO = "ftao88332-web/ftao88332-web.github.io"
BRANCH = "gh-pages"


def _get(url: str) -> dict | None:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "2kcn-prices"})
        with urllib.request.urlopen(req, timeout=40) as resp:
            return json.loads(resp.read() or b"{}")
    except Exception as exc:
        print(f"[warn] 取不到 {url}: {exc}")
        return None


def load(name: str) -> dict | None:
    """name: prices / hist / live"""
    repo = os.environ.get("PRICES_REPO") or os.environ.get("GITHUB_REPOSITORY") or DEFAULT_REPO
    return _get(f"https://raw.githubusercontent.com/{repo}/{BRANCH}/data/{name}.json")


def load_baseline() -> dict:
    prices = load("prices") or {}
    hist = load("hist") or {}
    live = load("live") or {}
    print(f"[base] prices {len(prices.get('cards') or {})} 卡 / hist {len((hist.get('cards') or {}))} 卡 / "
          f"recent {len(live.get('recent') or [])} 条")
    return {
        "prices": prices,
        "hist": hist if isinstance(hist.get("cards"), dict) else {"cards": {}},
        "recent": live.get("recent") or [],
        "active": prices.get("active") or [],
        "activePc": prices.get("activePc") or [],
    }
