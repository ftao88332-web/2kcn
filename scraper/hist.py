"""行情历史点位：自建 append 型时间序列。

2kdb 的 priceTrends 只有 ~30 个不带时间戳的点（≈7 小时），撑不起 1D / 7D 区间，
所以这里自己按采样累积：

  co / pc     24 小时窗口，10 分钟粒度（144 点）
  co7 / pc7    7 天窗口，1 小时粒度（168 点）

每张卡每平台最多 312 点，只给「有行情的活跃卡」记录，避免全库 1400 张把
hist.json 撑到几十 MB。
"""
import time

H24 = 24 * 3600
H7D = 7 * 24 * 3600
B24 = 900    # 24h 窗口的桶宽（15 分钟 → 96 点）
B7D = 7200   # 7d 窗口的桶宽（2 小时 → 84 点）

# 最多给多少张卡留历史（按最后采样时间淘汰最久没出现的）
MAX_CARDS = 50


def _push(series: list, ts: int, price: float, bucket: int) -> None:
    """同桶覆盖最后一个值，新桶追加。"""
    b = ts - ts % bucket
    if series and series[-1][0] == b:
        series[-1][1] = price
    elif series and series[-1][0] > b:
        # 时钟回拨或乱序：忽略
        return
    else:
        series.append([b, price])


def add(hist: dict, card_id, platform_key: str, ts: int, price) -> None:
    """platform_key: co / pc"""
    if price is None:
        return
    try:
        p = float(price)
    except (TypeError, ValueError):
        return
    if p <= 0:
        return
    ent = hist.setdefault(str(card_id), {})
    _push(ent.setdefault(platform_key, []), ts, p, B24)
    _push(ent.setdefault(platform_key + "7", []), ts, p, B7D)


def prune(hist: dict, now: int | None = None) -> dict:
    """裁掉超窗口的点，并按最近活跃时间只留 MAX_CARDS 张卡。"""
    now = int(now or time.time())
    kept: list[tuple[int, str, dict]] = []
    for cid, ent in hist.items():
        if not isinstance(ent, dict):
            continue
        for key in ("co", "pc"):
            s = ent.get(key)
            if isinstance(s, list):
                ent[key] = [pt for pt in s if now - pt[0] <= H24]
            s7 = ent.get(key + "7")
            if isinstance(s7, list):
                ent[key + "7"] = [pt for pt in s7 if now - pt[0] <= H7D]
        last = 0
        for key, s in ent.items():
            if isinstance(s, list) and s:
                last = max(last, s[-1][0])
        if last and any(isinstance(s, list) and s for s in ent.values()):
            kept.append((last, cid, ent))
    kept.sort(reverse=True)
    out: dict = {}
    for _, cid, ent in kept[:MAX_CARDS]:
        # 丢掉空序列，减小体积
        out[cid] = {k: v for k, v in ent.items() if isinstance(v, list) and v}
    return out


def change_pct(series: list, window_sec: int, now: int | None = None) -> float | None:
    """区间涨跌：窗口内首点 → 末点。"""
    now = int(now or time.time())
    pts = [p for p in series if now - p[0] <= window_sec]
    if len(pts) < 2 or not pts[0][1]:
        return None
    return (pts[-1][1] - pts[0][1]) / pts[0][1] * 100
