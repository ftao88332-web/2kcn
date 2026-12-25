#!/usr/bin/env node

/**
 * D1 行读事故恢复脚本：只负责「确认额度恢复 → 应用迁移 → 验证索引」。
 *
 * 默认只预览，不连接 Cloudflare。
 * 远端执行必须同时传 --apply 与 --confirm-reset。
 * 本脚本不会部署 Worker，也不会启用/暂停 GitHub Actions 工作流。
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKER_DIR = path.join(ROOT, "cloudflare", "worker");
const WRANGLER_CLI = path.join(
  WORKER_DIR,
  "node_modules",
  "wrangler",
  "wrangler-dist",
  "cli.js",
);
const MIGRATION = path.join(
  ROOT,
  "cloudflare",
  "migrations",
  "0002_badges_sale_index.sql",
);
const DATABASE = "2kcardlab-history";
const INDEX = "idx_badges_sale";
const KNOWN_FLAGS = new Set(["--apply", "--confirm-reset", "--local", "--help", "-h"]);

function usage() {
  console.log(`D1 行读恢复脚本（默认仅预览，不联网）

用法：
  node scripts/d1-recovery.mjs
      只打印执行计划，不连接 Cloudflare。

  node scripts/d1-recovery.mjs --apply --confirm-reset
      在额度重置后执行远端 SELECT 1、迁移和索引查询计划校验。
      不会部署 Worker，也不会恢复采集。

  node scripts/d1-recovery.mjs --local
      用本地 D1 验证同一套迁移与查询计划流程，不连接 Cloudflare。

人工前置条件：
  1. 已在 GitHub Actions 暂停 history-incremental。
  2. 当前已过 UTC 00:00（北京时间 08:00）额度重置点。
  3. 已确认远端 Worker 尚未部署本次错误语义提交。
`);
}

class RecoveryError extends Error {}

function utcNow() {
  return new Date().toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

function formatUtc(date) {
  return date.toISOString().replace("T", " ").replace(/:\d{2}\.\d{3}Z$/, " UTC");
}

function nextResetUtc(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

function formatBeijing(date) {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().replace("T", " ").replace(/:\d{2}\.\d{3}Z$/, "");
}

function tail(text, limit = 1200) {
  const value = String(text ?? "").trim();
  return value.length <= limit ? value : `…${value.slice(-limit)}`;
}

function stripAnsi(text) {
  return String(text ?? "").replace(/\u001b\[[0-9;]*m/g, "");
}

function runWrangler(args, { input, timeoutMs = 180_000 } = {}) {
  const result = spawnSync(process.execPath, [WRANGLER_CLI, ...args], {
    cwd: WORKER_DIR,
    encoding: "utf8",
    input,
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });

  if (result.error?.code === "ETIMEDOUT") {
    throw new RecoveryError(`Wrangler 超时（${Math.round(timeoutMs / 1000)}s）`);
  }
  if (result.error) throw new RecoveryError(`无法启动 Wrangler：${result.error.message}`);
  return result;
}

function parseJsonOutput(stdout) {
  const text = stripAnsi(stdout).trim();
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("[");
    const end = text.lastIndexOf("]");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        // 继续走统一的格式错误提示。
      }
    }
    throw new RecoveryError(`Wrangler 没有返回可解析的 JSON：${tail(text, 500)}`);
  }
}

function requireSuccess(result, action) {
  if (result.status !== 0) {
    const detail = [result.stderr, result.stdout].filter(Boolean).join("\n");
    throw new RecoveryError(`${action}失败：\n${tail(detail)}`);
  }
}

function querySql(sql, remote) {
  const mode = remote ? "--remote" : "--local";
  const result = runWrangler(
    ["d1", "execute", DATABASE, mode, "--json", "--command", sql],
    { timeoutMs: 45_000 },
  );
  requireSuccess(result, `执行查询失败（${sql.slice(0, 48)}）`);
  const payload = parseJsonOutput(result.stdout);
  const rows = Array.isArray(payload) ? payload : [payload];
  if (!rows.some((entry) => entry?.success === true)) {
    throw new RecoveryError("D1 查询没有返回 success=true");
  }
  return rows.flatMap((entry) => (Array.isArray(entry?.results) ? entry.results : []));
}

function assertLocalPrerequisites() {
  if (!existsSync(WRANGLER_CLI)) {
    throw new RecoveryError(`找不到 Wrangler：${WRANGLER_CLI}`);
  }
  if (!existsSync(MIGRATION)) {
    throw new RecoveryError(`找不到迁移文件：${MIGRATION}`);
  }
  const sql = readFileSync(MIGRATION, "utf8");
  const expected = /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_badges_sale\s+ON\s+auction_badges\s*\(\s*sale_id\s*\)/i;
  if (!expected.test(sql)) {
    throw new RecoveryError("0002 迁移不包含预期的 idx_badges_sale(sale_id) 语句");
  }
}

function preview() {
  const now = new Date();
  const reset = nextResetUtc(now);
  console.log("模式：预览（不会连接 Cloudflare）");
  console.log(`当前时间：${formatUtc(now)}`);
  console.log(`下一次重置点：${formatUtc(reset)}（北京时间 ${formatBeijing(reset)}）`);
  console.log(`数据库：${DATABASE}`);
  console.log(`迁移：${path.relative(ROOT, MIGRATION)}`);
  console.log("\n远端执行顺序（需人工暂停 history-incremental）：");
  console.log("  1. SELECT 1，确认 D1 额度已经恢复");
  console.log("  2. wrangler d1 migrations apply 2kcardlab-history --remote");
  console.log(`  3. 查询 sqlite_master，确认 ${INDEX} 存在`);
  console.log("  4. EXPLAIN QUERY PLAN，确认使用 SEARCH ... idx_badges_sale");
  console.log("\n确认重置且已暂停采集后运行：");
  console.log("  node scripts/d1-recovery.mjs --apply --confirm-reset");
  console.log("\n脚本不会部署 Worker 或恢复工作流；索引生效后仍需按手册人工继续。");
}

function recover(local) {
  const modeLabel = local ? "本地模拟" : "远端恢复";
  console.log(`模式：${modeLabel}`);
  console.log(`开始时间：${utcNow()}`);
  assertLocalPrerequisites();

  console.log("\n[1/4] 确认 D1 可读（SELECT 1）…");
  const probe = querySql("SELECT 1 AS ok", !local);
  if (probe.length === 0) throw new RecoveryError("SELECT 1 没有返回结果，停止");
  console.log("  通过：D1 查询成功。");

  console.log("\n[2/4] 应用 0002_badges_sale_index.sql …");
  const migration = runWrangler(
    ["d1", "migrations", "apply", DATABASE, local ? "--local" : "--remote"],
    { input: "y\n", timeoutMs: 240_000 },
  );
  requireSuccess(migration, "索引迁移");
  console.log("  通过：迁移命令返回成功。");

  console.log(`\n[3/4] 确认 ${INDEX} 存在 …`);
  const indexRows = querySql(
    "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_badges_sale'",
    !local,
  );
  if (!indexRows.some((row) => row?.name === INDEX)) {
    throw new RecoveryError(`没有找到索引 ${INDEX}，立即停止`);
  }
  console.log(`  通过：找到 ${INDEX}。`);

  console.log("\n[4/4] 校验查询计划 …");
  const planRows = querySql(
    "EXPLAIN QUERY PLAN SELECT sale_id, COUNT(*) FROM auction_badges WHERE sale_id IN ('x','y') GROUP BY sale_id",
    !local,
  );
  const detail = planRows.map((row) => String(row?.detail ?? "")).join(" | ");
  const usesIndex =
    /\bSEARCH auction_badges USING (?:COVERING )?INDEX idx_badges_sale\b/i.test(detail);
  const scansTable = /\bSCAN auction_badges\b/i.test(detail);
  console.log(`  查询计划：${detail || "（空）"}`);
  if (!usesIndex || scansTable) {
    throw new RecoveryError("查询计划没有命中 idx_badges_sale，立即停止后续操作");
  }
  console.log("  通过：查询计划为 SEARCH，索引已生效。");

  if (local) {
    console.log("\n本地模拟完成。没有连接 Cloudflare。");
    return;
  }

  console.log("\n远端索引迁移与校验已完成。脚本在此停止，未部署 Worker、未恢复采集。");
  console.log("接下来按 docs/d1-recovery-runbook.md：");
  console.log("  1. 恢复 history-incremental 并跑一轮 ingest；");
  console.log("  2. 用 d1 insights 核对单次行读已从约 28.5 万降到千级；");
  console.log("  3. 确认后人工执行 wrangler deploy 部署 Worker 错误语义。");
}

function main() {
  const rawArgs = process.argv.slice(2);
  const unknown = rawArgs.filter((arg) => !KNOWN_FLAGS.has(arg));
  if (unknown.length) {
    throw new RecoveryError(`未知参数：${unknown.join(" ")}`);
  }
  if (rawArgs.includes("--help") || rawArgs.includes("-h")) {
    usage();
    return;
  }

  const local = rawArgs.includes("--local");
  const apply = rawArgs.includes("--apply");
  const confirmed = rawArgs.includes("--confirm-reset");

  if (local && (apply || confirmed)) {
    throw new RecoveryError("--local 不能与远端确认参数混用");
  }
  if (apply && !confirmed) {
    throw new RecoveryError(
      "--apply 必须同时带 --confirm-reset；请先暂停 history-incremental 并确认额度已重置",
    );
  }
  if (confirmed && !apply) {
    throw new RecoveryError("--confirm-reset 只能与 --apply 一起使用");
  }

  if (local || apply) {
    recover(local);
  } else {
    preview();
  }
}

try {
  main();
} catch (error) {
  if (error instanceof RecoveryError) {
    console.error(`\n已停止：${error.message}`);
    process.exitCode = 1;
  } else {
    console.error(error);
    process.exitCode = 1;
  }
}
