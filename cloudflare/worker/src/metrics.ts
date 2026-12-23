/**
 * 观测：给 D1 包一层透明计量，统计「查询条数 / 行读取 / 耗时」。
 *
 * 设计要点：
 *  - 只在 Worker 内部生效，不改变任何 SQL 语义，也不改变 Env 类型。
 *  - `.all()` / `.raw()` 能拿到 D1Meta.rows_read（D1 计费口径就是它）；
 *    `.first()` 返回的是单行对象、没有 meta，所以行读取只记 all/raw 的部分，
 *    对外标注为近似值（X-D1-Rows / Server-Timing 里明确写 rows≈）。
 *  - ingest 的 `.batch()` 也照样透传（写入侧不改语义，只记耗时）。
 */

export interface DbMetrics {
  /** D1 计费口径的近似行读取（仅统计能取到 meta 的调用） */
  rows: number;
  queries: number;
  ms: number;
}

const MEASURED = ["all", "raw", "run"];

type Meta = { rows_read?: number };

function wrapStatement(stmt: D1PreparedStatement, m: DbMetrics): D1PreparedStatement {
  const proxy: D1PreparedStatement = new Proxy(stmt, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);

      if (prop === "bind") {
        return (...args: unknown[]) =>
          wrapStatement((value as (...a: unknown[]) => D1PreparedStatement).apply(target, args), m);
      }

      if (typeof value === "function" && MEASURED.includes(prop as string)) {
        return async (...args: unknown[]) => {
          const t0 = performance.now();
          try {
            const res = await (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
            const meta = (res as { meta?: Meta } | null)?.meta;
            if (meta && typeof meta.rows_read === "number") m.rows += meta.rows_read;
            return res;
          } finally {
            m.queries += 1;
            m.ms += performance.now() - t0;
          }
        };
      }

      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return proxy;
}

/** 返回计量用的 DB 副本与计数器 */
export function meterDb(raw: D1Database): { db: D1Database; m: DbMetrics } {
  const m: DbMetrics = { rows: 0, queries: 0, ms: 0 };

  const db: D1Database = new Proxy(raw, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) => wrapStatement(target.prepare(sql), m);
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  return { db, m };
}

/** Server-Timing：db;dur=…;desc="q=… rows≈…"，并附 cache 段 */
export function serverTiming(m: DbMetrics, cache: string, totalMs: number): string {
  const parts = [
    `db;dur=${m.ms.toFixed(1)};desc="q=${m.queries} rows≈${m.rows}"`,
    `cache;desc="${cache}"`,
    `total;dur=${totalMs.toFixed(1)}`,
  ];
  return parts.join(", ");
}
