"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import cards from "@/data/cards_index.json";
import type { IndexCard } from "@/lib/core";
import { withBase } from "@/lib/core";
import CardPicker from "@/components/card-picker";
import { TIER_COLOR } from "@/lib/i18n";
import {
  POSITIONS, POS_CN, type Pos, type RankItem, type RankingsDoc, type Scheme,
  readDoc, writeDoc, newScheme, emptyPositions, emptySlots, emptyLocked,
} from "@/lib/rankings";

const ALL = cards as unknown as IndexCard[];
const BY_ID = new Map<number, IndexCard>(ALL.map((c) => [c.id, c]));

/** 分享链接载荷：只放榜单结构，不放任何本地/身份信息 */
function encodeScheme(s: Scheme): string {
  const payload = {
    n: s.name, d: s.description, p: s.positions, sl: s.slots, l: s.locked,
  };
  return encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify(payload)))));
}

function decodeScheme(raw: string): Scheme | null {
  try {
    const p = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(raw)))));
    if (!p || !p.p) return null;
    return {
      ...newScheme(String(p.n || "分享的排名"), String(p.d || "")),
      positions: { ...emptyPositions(), ...p.p },
      slots: { ...emptySlots(), ...(p.sl ?? {}) },
      locked: { ...emptyLocked(), ...(p.l ?? {}) },
    };
  } catch {
    return null;
  }
}

export default function RankingsPage() {
  const [doc, setDoc] = useState<RankingsDoc | null>(null);
  const [pos, setPos] = useState<Pos>("PG");
  const [picker, setPicker] = useState(false);
  const [schemeDialog, setSchemeDialog] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [undoStack, setUndoStack] = useState<{ pos: Pos; items: RankItem[] }[]>([]);
  const [busy, setBusy] = useState(false);

  // localStorage 只能在挂载后读，避免静态导出的 hydration 差异
  useEffect(() => {
    let d = readDoc();
    const m = window.location.hash.match(/#rk=([^&]+)/);
    if (m) {
      const shared = decodeScheme(m[1]);
      if (shared) {
        d = { ...d, active_id: shared.id, schemes: [...d.schemes, shared] };
        writeDoc(d);
      }
    }
    setDoc(d);
  }, []);

  const scheme = useMemo(
    () => doc?.schemes.find((s) => s.id === doc.active_id) ?? doc?.schemes[0] ?? null,
    [doc]
  );
  const items = scheme ? scheme.positions[pos] : [];
  const locked = scheme ? scheme.locked[pos] : false;

  const commit = (next: RankingsDoc) => { setDoc(next); writeDoc(next); };

  const patchScheme = (mut: (s: Scheme) => Scheme) => {
    if (!doc || !scheme) return;
    const updated = mut({ ...scheme, updated_at: new Date().toISOString() });
    commit({ ...doc, schemes: doc.schemes.map((s) => (s.id === updated.id ? updated : s)) });
  };

  /** 任何位置内容变更都先进撤销栈，再落盘。 */
  const changePos = (p: Pos, next: RankItem[]) => {
    if (!scheme) return;
    setUndoStack((s) => [...s.slice(-9), { pos: p, items: scheme.positions[p] }]);
    patchScheme((s) => ({ ...s, positions: { ...s.positions, [p]: next } }));
  };

  const undo = () => {
    const last = undoStack[undoStack.length - 1];
    if (!last || !scheme) return;
    setUndoStack((s) => s.slice(0, -1));
    setPos(last.pos);
    patchScheme((s) => ({ ...s, positions: { ...s.positions, [last.pos]: last.items } }));
  };

  const addCard = (id: number) => {
    if (items.some((it) => it.card_id === id)) return;
    changePos(pos, [...items, { card_id: id, note: "" }]);
    setPicker(false);
  };

  const removeAt = (i: number) => changePos(pos, items.filter((_, k) => k !== i));

  const setNote = (i: number, note: string) => {
    const next = items.map((it, k) => (k === i ? { ...it, note } : it));
    // 备注单独走不压栈的写入，避免每敲一个字都生成一步撤销
    patchScheme((s) => ({ ...s, positions: { ...s.positions, [pos]: next } }));
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = items.slice();
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    changePos(pos, next);
  };

  const toggleLock = () => {
    patchScheme((s) => ({ ...s, locked: { ...s.locked, [pos]: !s.locked[pos] } }));
  };

  /** 卡槽网格：至少 5 槽，且保证已排的卡都放得下 */
  const slotCount = Math.max(scheme?.slots[pos] ?? 5, items.length, 5);

  const addSlots = () =>
    patchScheme((s) => ({ ...s, slots: { ...s.slots, [pos]: (s.slots[pos] ?? 5) + 5 } }));

  const dropAt = (to: number) => {
    if (dragFrom === null) return;
    const target = to >= items.length ? items.length - 1 : to;
    if (target >= 0) move(dragFrom, target);
    setDragFrom(null);
  };

  const createScheme = (value: string) => {
    if (!doc) return;
    const fresh = newScheme(value.trim() || "未命名方案");
    commit({ ...doc, active_id: fresh.id, schemes: [...doc.schemes, fresh] });
    setPos("PG");
    setUndoStack([]);
    setSchemeDialog(null);
  };

  /** 分享链接：把榜单编码进 hash，打开即还原成一个新方案 */
  const shareLink = async () => {
    if (!scheme) return;
    const url = `${window.location.origin}${window.location.pathname}#rk=${encodeScheme(scheme)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("复制分享链接", url);
    }
  };

  /** 导出图片：整份方案（按位置分块）一张 PNG */
  async function exportPng() {
    if (!scheme || busy) return;
    setBusy(true);
    try {
      const blocks = POSITIONS
        .map((p) => ({ p, items: scheme.positions[p] }))
        .filter((b) => b.items.length > 0);
      const total = blocks.reduce((n, b) => n + b.items.length, 0);
      const flat = blocks.flatMap((b) => b.items.map((it) => ({ it, p: b.p, c: BY_ID.get(it.card_id) })));
      const imgs = await Promise.all(flat.map((r) =>
        r.c?.image ? loadImage(withBase(r.c.image)) : Promise.resolve(null)));

      const W = 960, HEAD = 200, BLOCK = 44, ROW = 132, FOOT = 74;
      const bodyH = blocks.length ? blocks.reduce((n, b) => n + BLOCK + b.items.length * ROW, 0) : ROW;
      const H = HEAD + bodyH + FOOT;
      const scale = 2;
      const cv = document.createElement("canvas");
      cv.width = W * scale;
      cv.height = H * scale;
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      ctx.scale(scale, scale);

      ctx.fillStyle = "#0F1118";
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#4F8CFF";
      ctx.fillRect(0, 0, W, 6);

      ctx.fillStyle = "#E8EBF2";
      ctx.font = "800 34px system-ui, 'Microsoft YaHei', sans-serif";
      ctx.fillText("我的球员排名", 48, 72);
      ctx.fillStyle = "#4F8CFF";
      ctx.font = "700 20px system-ui, 'Microsoft YaHei', sans-serif";
      ctx.fillText(scheme.name, 48, 110);
      ctx.fillStyle = "#98A2B3";
      ctx.font = "500 15px system-ui, 'Microsoft YaHei', sans-serif";
      ctx.fillText(
        `共 ${total} 名球员  ·  更新 ${scheme.updated_at.slice(0, 16).replace("T", " ")}`,
        48, 144
      );

      if (!blocks.length) {
        ctx.fillStyle = "#4A5065";
        ctx.font = "600 18px system-ui, 'Microsoft YaHei', sans-serif";
        ctx.fillText("这个方案还没有排名", 48, HEAD + 60);
      }

      let y = HEAD;
      let idx = 0;
      for (const b of blocks) {
        ctx.fillStyle = "#4F8CFF";
        ctx.font = "800 17px system-ui, 'Microsoft YaHei', sans-serif";
        ctx.fillText(`${b.p} · ${POS_CN[b.p]}`, 48, y + 24);
        y += BLOCK;

        for (let i = 0; i < b.items.length; i += 1) {
          const r = flat[idx];
          idx += 1;

          ctx.strokeStyle = "rgba(58,64,84,0.9)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(48, y + ROW - 14);
          ctx.lineTo(W - 48, y + ROW - 14);
          ctx.stroke();

          ctx.fillStyle = "#4F8CFF";
          ctx.font = "800 26px ui-monospace, monospace";
          ctx.textAlign = "left";
          ctx.fillText(String(i + 1), 48, y + 72);

          const IX = 96, IY = y + 6, IW = 84, IH = 112;
          ctx.fillStyle = "#1A1D29";
          roundRect(ctx, IX, IY, IW, IH, 8);
          ctx.fill();
          const img = imgs[idx - 1];
          if (img) {
            ctx.save();
            roundRect(ctx, IX, IY, IW, IH, 8);
            ctx.clip();
            ctx.drawImage(img, IX, IY, IW, IH);
            ctx.restore();
          }

          ctx.fillStyle = "#E8EBF2";
          ctx.font = "700 19px system-ui, 'Microsoft YaHei', sans-serif";
          ctx.textAlign = "left";
          ctx.fillText(clip(ctx, r.c?.name ?? `#${r.it.card_id}`, 420), IX + IW + 20, y + 44);
          ctx.fillStyle = "#4F8CFF";
          ctx.font = "800 24px ui-monospace, monospace";
          ctx.textAlign = "right";
          ctx.fillText(String(r.c?.overall ?? "-"), W - 48, y + 44);

          ctx.textAlign = "left";
          ctx.fillStyle = "#7A8497";
          ctx.font = "500 13px system-ui, 'Microsoft YaHei', sans-serif";
          const meta = [
            [r.c?.position, r.c?.sec].filter(Boolean).join("/"),
            r.c?.theme ?? r.c?.collection ?? "",
          ].filter(Boolean).join(" · ");
          ctx.fillText(clip(ctx, meta, 420), IX + IW + 20, y + 70);

          if (r.it.note.trim()) {
            ctx.fillStyle = "#C9D1E0";
            ctx.font = "500 14px system-ui, 'Microsoft YaHei', sans-serif";
            ctx.fillText(clip(ctx, r.it.note.trim(), 420), IX + IW + 20, y + 96);
          }

          y += ROW;
        }
      }

      ctx.fillStyle = "#4A5065";
      ctx.font = "500 13px system-ui, sans-serif";
      ctx.fillText("2K Card Lab  ·  2kcardlab.top", 48, H - 24);

      cv.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `2k27-rankings-${scheme.name}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      });
    } finally {
      setBusy(false);
    }
  }

  if (!doc || !scheme) {
    return <div className="py-20 text-center text-sm text-slate-500">正在读取本地排名…</div>;
  }

  const names = new Set(items.map((it) => it.card_id));

  return (
    <div className="space-y-5">
      <header className="rounded-2xl border border-court-600 bg-court-800 p-5">
        <p className="text-[11px] font-bold uppercase tracking-[0.3em] text-accent">MY RANKINGS</p>
        <h1 className="mt-2 text-2xl font-black text-white">我的球员排名</h1>
      </header>

      {/* 方案 */}
      <section className="rounded-2xl border border-court-600 bg-court-800 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-muted">我的排名方案</span>
          {doc.schemes.map((s) => {
            const total = POSITIONS.reduce((n, p) => n + s.positions[p].length, 0);
            const active = s.id === doc.active_id;
            return (
              <button key={s.id} onClick={() => { commit({ ...doc, active_id: s.id }); setUndoStack([]); setPos("PG"); }}
                className={`rounded-lg border px-3 py-1.5 text-xs transition ${active ? "border-accent bg-accent/10 text-accent" : "border-court-600 text-slate-300 hover:border-accent/50"}`}>
                {s.name} <span className="ml-1 text-[10px] text-slate-500">{total}</span>
              </button>
            );
          })}
          <button onClick={() => setSchemeDialog("")}
            className="rounded-lg border border-court-600 px-3 py-1.5 text-xs text-slate-400 hover:border-accent/50 hover:text-white">+ 新建方案</button>
        </div>
        {scheme.description && <p className="mt-2 text-[11px] text-slate-500">{scheme.description} · 更新于 {scheme.updated_at.slice(0, 16).replace("T", " ")}</p>}
        <div className="mt-3 flex flex-wrap gap-2 border-t border-court-600 pt-3">
          <button onClick={exportPng} disabled={busy}
            className="rounded-lg bg-accent px-3 py-1.5 text-[11px] font-bold text-[#08121c] transition hover:brightness-110 disabled:opacity-50">
            {busy ? "生成中…" : "导出图片"}
          </button>
          <button onClick={shareLink}
            className="rounded-lg border border-accent/50 px-3 py-1.5 text-[11px] font-bold text-accent hover:bg-accent/10">
            {copied ? "链接已复制 ✓" : "分享链接"}
          </button>
        </div>
      </section>

      {/* 位置 */}
      <section className="rounded-2xl border border-court-600 bg-court-800 p-4">
        <div className="flex flex-wrap items-center gap-2 border-b border-court-600 pb-3">
          <span className="text-[11px] text-muted">我的榜单</span>
          {POSITIONS.map((p) => (
            <button key={p} onClick={() => { setPos(p); setUndoStack([]); }}
              className={`rounded-lg border px-3 py-1.5 text-xs transition ${pos === p ? "border-accent bg-accent/10 text-accent" : "border-court-600 text-slate-300 hover:border-accent/50"}`}>
              {p} <span className="ml-1 text-[10px] text-slate-500">{scheme.positions[p].length}</span>
              {scheme.locked[p] && <span className="ml-1">🔒</span>}
            </button>
          ))}
          <span className="ml-auto text-[11px] text-slate-500">{POS_CN[pos]} · 共 {items.length} 名球员</span>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button onClick={() => setPicker(true)} disabled={locked}
            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-[#08121c] disabled:cursor-not-allowed disabled:opacity-40">
            添加球员卡
          </button>
          <button onClick={undo} disabled={undoStack.length === 0}
            className="rounded-lg border border-court-600 px-2.5 py-1.5 text-[11px] text-slate-400 disabled:opacity-40 hover:text-white">
            撤销{undoStack.length ? `（${undoStack.length}）` : ""}
          </button>
          <button onClick={toggleLock}
            className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${locked ? "border-warning/60 text-warning" : "border-court-600 text-slate-400 hover:text-white"}`}>
            {locked ? "已锁定 · 点击解锁" : "锁定本位置"}
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: slotCount }).map((_, i) => {
            const it = items[i];
            if (!it) {
              return (
                <button key={`slot-${i}`} onClick={() => { if (!locked) setPicker(true); }} disabled={locked}
                  onDragOver={(e) => { if (dragFrom !== null) e.preventDefault(); }}
                  onDrop={(e) => { e.preventDefault(); dropAt(i); }}
                  className="flex min-h-[170px] flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-court-600 bg-court-700/20 text-slate-600 transition hover:border-accent/60 hover:text-accent disabled:cursor-not-allowed disabled:hover:border-court-600">
                  <span className="text-2xl leading-none">＋</span>
                  <span className="text-[11px]">{locked ? "已锁定" : "添加球员"}</span>
                  <span className="font-mono text-[10px] text-slate-700">#{i + 1}</span>
                </button>
              );
            }
            const c = BY_ID.get(it.card_id);
            return (
              <div key={it.card_id}
                draggable={!locked}
                onDragStart={() => setDragFrom(i)}
                onDragOver={(e) => { if (dragFrom !== null) e.preventDefault(); }}
                onDrop={(e) => { e.preventDefault(); dropAt(i); }}
                onDragEnd={() => setDragFrom(null)}
                className={`group overflow-hidden rounded-xl border bg-court-700/50 transition ${dragFrom === i ? "border-accent opacity-60" : "border-court-600 hover:border-accent/50"} ${locked ? "" : "cursor-grab"}`}>
                <div className="relative bg-court-900">
                  {c?.tier != null && (
                    <div className="h-[3px] w-full" style={{ background: TIER_COLOR[c.tier] ?? "#29394D" }} />
                  )}
                  {c?.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={withBase(c.image)} alt="" className="aspect-[3/4] w-full object-cover" loading="lazy" draggable={false} />
                  ) : <div className="aspect-[3/4] w-full" />}
                  <span className="absolute left-1 top-1 rounded bg-court-900/90 px-1.5 py-0.5 font-mono text-[11px] font-bold text-accent">#{i + 1}</span>
                  {c?.overall != null && (
                    <span className="absolute right-1 top-1 rounded bg-court-900/90 px-1.5 py-0.5 font-mono text-[11px] font-bold text-ink">{c.overall}</span>
                  )}
                  {!locked && (
                    <span className="absolute bottom-1 left-1 rounded bg-court-900/80 px-1 py-0.5 text-[10px] text-slate-400 opacity-0 transition group-hover:opacity-100">⋮⋮ 拖动</span>
                  )}
                </div>
                <div className="space-y-1 p-1.5">
                  <Link href={`/card/${c?.id}/`} className="block truncate text-[11px] font-medium text-ink hover:text-accent">
                    {c?.name ?? `未知卡片 #${it.card_id}`}
                  </Link>
                  <p className="truncate text-[10px] text-slate-500">
                    {c?.version ?? ""}{c?.sec ? ` · ${c.sec}` : ""}
                  </p>
                  <input value={it.note} onChange={(e) => setNote(i, e.target.value)} placeholder="评价（选填）" disabled={locked}
                    className="h-6 w-full rounded border border-court-600 bg-court-900 px-1.5 text-[10px] text-ink outline-none focus:border-accent" />
                  <div className="flex items-center justify-between text-[10px]">
                    <button onClick={() => move(i, i - 1)} disabled={locked || i === 0}
                      className="rounded border border-court-600 px-1.5 py-0.5 text-slate-400 disabled:opacity-30 hover:text-white">↑</button>
                    <button onClick={() => move(i, i + 1)} disabled={locked || i === items.length - 1}
                      className="rounded border border-court-600 px-1.5 py-0.5 text-slate-400 disabled:opacity-30 hover:text-white">↓</button>
                    <button onClick={() => removeAt(i)} disabled={locked}
                      className="rounded border border-court-600 px-1 py-0.5 text-rose-400/80 disabled:opacity-30 hover:text-rose-300">移除</button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">{slotCount} 个卡槽 · 已排 {items.length} 名球员</span>
          <button onClick={addSlots} disabled={locked}
            className="rounded-lg border border-court-600 px-2.5 py-1 text-[11px] text-slate-400 hover:text-white disabled:opacity-40">+ 增加卡槽（5 个）</button>
        </div>

        {locked && <p className="mt-3 text-[11px] text-warning">本位置已锁定</p>}
      </section>

      <CardPicker open={picker} cards={ALL} excludes={names} onPick={addCard} onClose={() => setPicker(false)} />

      {schemeDialog !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setSchemeDialog(null)}>
          <div className="w-full max-w-sm rounded-2xl border border-court-600 bg-court-800 p-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-bold text-ink">新建排名方案</h3>
            <input autoFocus value={schemeDialog} onChange={(e) => setSchemeDialog(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") createScheme(schemeDialog); }}
              placeholder="如 竞技场实战排名 / 性价比排名"
              className="mt-3 h-9 w-full rounded-lg border border-court-600 bg-court-900 px-2 text-xs text-ink outline-none focus:border-accent" />
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => setSchemeDialog(null)} className="rounded-lg border border-court-600 px-3 py-1.5 text-xs text-slate-400">取消</button>
              <button onClick={() => createScheme(schemeDialog)}
                className="rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-[#08121c]">确定</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Canvas 文本超宽截断 */
function clip(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + "…").width > max) s = s.slice(0, -1);
  return s + "…";
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
  ctx.closePath();
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
