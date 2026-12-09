-- 2K Card Lab 拍卖成交历史 · 第一版结构
-- 设计口径（已与用户确认）：
--   1. 成交 ID 用 (source_pool, sale_id) 复合主键，保留来源池，便于日后查异常；
--   2. platform 由来源池 + id 前缀推导，二者同时落库；未知前缀/冲突时由采集端记异常，不静默归类；
--   3. 徽章只存等级（hof/legend/gold/unknown）与原始 id，不存名称，不伪造；
--   4. 历史只追加，不做任何自动过期/清理任务。

-- 1. 成交主表：一笔真实成交一行
CREATE TABLE IF NOT EXISTS auction_sales (
    sale_id             TEXT    NOT NULL,          -- 源接口真实成交 ID
    source_pool         TEXT    NOT NULL,          -- 原始采集池：pc / xbox / consoles / playstation
    platform            TEXT    NOT NULL
        CHECK (platform IN ('pc', 'consoles')),
    card_id             INTEGER NOT NULL,          -- relationId，同一张卡在前端的主键
    player_id           INTEGER,                   -- 源接口 playerId，仅作参考
    player_name         TEXT,
    overall             INTEGER,
    tier                INTEGER,
    collection          TEXT,
    theme               TEXT,

    sold_price          INTEGER NOT NULL CHECK (sold_price >= 0),
    buyout_value        INTEGER NOT NULL DEFAULT 0,
    bid_count           INTEGER NOT NULL DEFAULT 0,
    avg_price           INTEGER,                   -- 源接口给的同期均价，仅供对照
    sold_at             INTEGER NOT NULL,          -- Unix 秒（endtimeUtc）

    badge_count         INTEGER NOT NULL DEFAULT 0,
    hof_count           INTEGER NOT NULL DEFAULT 0,
    legend_count        INTEGER NOT NULL DEFAULT 0,
    gold_count          INTEGER NOT NULL DEFAULT 0,
    badge_mapping_version TEXT  NOT NULL,          -- 等级映射规则版本，规则变了可重算

    foil                INTEGER NOT NULL DEFAULT 0,
    is_original         INTEGER NOT NULL DEFAULT 0,
    serial_number       INTEGER,
    max_number          INTEGER,

    source              TEXT    NOT NULL,          -- 数据来源标识，如 2kdb:getSalesHistory
    raw_hash            TEXT,                      -- 原始记录指纹，仅审计用，不作唯一键
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL,

    PRIMARY KEY (source_pool, sale_id)
);

-- 2. 徽章明细：一笔成交 N 行，只到等级，不到名称
CREATE TABLE IF NOT EXISTS auction_badges (
    source_pool         TEXT    NOT NULL,
    sale_id             TEXT    NOT NULL,
    badge_id            INTEGER NOT NULL,          -- 源接口 userCardBadge[] 里的原始数字 id
    badge_level         TEXT    NOT NULL
        CHECK (badge_level IN ('hof', 'legend', 'gold', 'unknown')),
    badge_mapping_version TEXT  NOT NULL,
    created_at          INTEGER NOT NULL,

    PRIMARY KEY (source_pool, sale_id, badge_id),
    FOREIGN KEY (source_pool, sale_id)
        REFERENCES auction_sales(source_pool, sale_id)
        ON DELETE CASCADE
);

-- 3. 采集游标：补录任务与日常增量各用各的 collector_name，游标互不覆盖
CREATE TABLE IF NOT EXISTS collector_state (
    collector_name      TEXT    NOT NULL,          -- history-backfill / history-incremental
    platform            TEXT    NOT NULL,          -- 采集池
    cursor_value        TEXT,                      -- 下一页游标 JSON: {"value":..,"id":".."}
    last_success_at     INTEGER,
    last_full_scan_at   INTEGER,
    last_status         TEXT,
    updated_at          INTEGER NOT NULL,

    PRIMARY KEY (collector_name, platform)
);

-- 4. 每轮采集运行记录：排查漏采/重复/接口异常
CREATE TABLE IF NOT EXISTS collector_runs (
    run_id              TEXT    PRIMARY KEY,
    collector_name      TEXT    NOT NULL,
    platform            TEXT    NOT NULL,
    started_at          INTEGER NOT NULL,
    finished_at         INTEGER,
    fetched_count       INTEGER NOT NULL DEFAULT 0,
    inserted_count      INTEGER NOT NULL DEFAULT 0,
    duplicate_count     INTEGER NOT NULL DEFAULT 0,
    failed_count        INTEGER NOT NULL DEFAULT 0,
    status              TEXT    NOT NULL,          -- running / ok / partial / failed
    error_message       TEXT
);

-- 5. 查询索引
CREATE INDEX IF NOT EXISTS idx_sales_card_time     ON auction_sales(card_id, sold_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_platform_time ON auction_sales(platform, sold_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_time          ON auction_sales(sold_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_card_price    ON auction_sales(card_id, sold_price DESC);
CREATE INDEX IF NOT EXISTS idx_sales_badges_time   ON auction_sales(badge_count, sold_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_card_badges   ON auction_sales(card_id, badge_count, sold_at DESC);
CREATE INDEX IF NOT EXISTS idx_badges_level        ON auction_badges(badge_id, badge_level, sale_id);
