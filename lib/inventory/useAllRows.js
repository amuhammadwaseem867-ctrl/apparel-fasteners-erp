"use client";

import { useCallback, useEffect, useState } from "react";

import { apiRequest } from "@/lib/api/client";

/*
 * One scrolling list in place of Next / Previous pages (D-101): loads every
 * page of a paged API (100 rows a call) and joins them. Rows show as soon as
 * the first page arrives; the rest follow. A path that changes (a new search
 * or filter) drops what was loading for the old one. Stops at `limit` rows
 * and says so (`truncated`).
 *
 *   const { rows, data, loading, done, error, truncated, reload } =
 *     useAllRows("/api/inventory/movements?search=x", "movements");
 */
export default function useAllRows(path, key, { limit = 10000 } = {}) {
  const [state, setState] = useState({ key: "", rows: [], data: null, loading: false, done: false, error: "", truncated: false });
  const [version, setVersion] = useState(0);
  const current = `${path}|${version}`;

  useEffect(() => {
    if (!path) return undefined;
    let active = true;
    const join = path.includes("?") ? "&" : "?";
    const stamp = `${path}|${version}`;

    (async () => {
      const rows = [];
      for (let page = 1; active; page += 1) {
        const data = await apiRequest(`${path}${join}page=${page}&pageSize=100`);
        if (!active) return;
        rows.push(...(data?.[key] ?? []));
        const truncated = rows.length >= limit && Boolean(data?.hasMore);
        const more = Boolean(data?.hasMore) && !truncated;
        setState({ key: stamp, rows: [...rows], data, loading: more, done: !more, error: "", truncated });
        if (!more) return;
      }
    })().catch((cause) => {
      if (active) setState((previous) => ({ ...previous, key: stamp, rows: previous.key === stamp ? previous.rows : [], loading: false, done: true, error: cause?.message || "Unable to load data." }));
    });

    return () => {
      active = false;
    };
  }, [path, key, limit, version]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);
  if (!path) return { rows: [], data: null, loading: false, done: true, error: "", truncated: false, reload };
  // Until the first page for this path arrives, it is loading with no rows (rows of an old search never show).
  if (state.key !== current) return { rows: [], data: null, loading: true, done: false, error: "", truncated: false, reload };
  return { ...state, reload };
}
