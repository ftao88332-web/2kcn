"use client";

import { useCallback, useEffect, useState } from "react";

const STORE = "fav_v1";
const isBrowser = typeof window !== "undefined";

function read(): Set<number> {
  if (!isBrowser) return new Set();
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) || "[]");
    return new Set((Array.isArray(raw) ? raw : []).map(Number).filter(Boolean));
  } catch {
    return new Set();
  }
}

/**
 * 本地收藏夹（localStorage），跨页面共享。
 *
 * 静态导出的 HTML 永远是无收藏状态，所以首帧必须也是空集合：不能在 `useState`
 * 初始化函数里读 localStorage，否则客户端首帧与 HTML 不一致，React 会抛
 * #418 / #423（整树退回客户端渲染）。收藏在挂载后的 effect 里读取；
 * 读到之前（ready === false）禁止写盘，避免首帧的空集合把已有收藏覆盖掉。
 */
export function useFavorites() {
  const [favs, setFavs] = useState<Set<number>>(() => new Set());
  const [ready, setReady] = useState(false);

  // 挂载后再读盘：首帧已与 HTML 对齐，读到的收藏不会造成 hydration 不一致。
  useEffect(() => {
    setFavs(read());
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return; // 读盘完成前不写，防止用空集合覆盖用户已有收藏
    localStorage.setItem(STORE, JSON.stringify([...favs]));
  }, [favs, ready]);

  const toggle = useCallback((id: number) => {
    setFavs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const has = useCallback((id: number) => favs.has(id), [favs]);

  return { favs: [...favs], toggle, has };
}
