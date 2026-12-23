"use client";

import * as React from "react";
import { BOARD_HORIZON_DAYS, type BoardData } from "@/features/calendar/board-types";
import { addDaysIso, BoardStore, daysBetween } from "./board-math";

const PART_DAYS = 90;

/** Loads the calendar piece by piece as it is scrolled, and again after a change. */
export function useBoard(initial: BoardData, channel: string) {
  const [parts, setParts] = React.useState<Map<number, BoardData>>(() => new Map([[0, initial]]));
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(0);
  const asked = React.useRef(new Set([0]));
  const generation = React.useRef(0);
  const start = initial.from;
  const end = addDaysIso(initial.today, BOARD_HORIZON_DAYS);
  const totalDays = daysBetween(start, end);

  const load = React.useCallback(
    async (index: number) => {
      const from = addDaysIso(start, index * PART_DAYS);
      const to = addDaysIso(start, Math.min(totalDays, (index + 1) * PART_DAYS));
      if (index < 0 || from >= to) return;
      asked.current.add(index);
      const mine = generation.current;
      setLoading((n) => n + 1);
      try {
        const q = new URLSearchParams({ from, to, ...(channel ? { channel } : {}) });
        const res = await fetch(`/api/calendar/board?${q}`);
        if (!res.ok) throw new Error();
        const data = (await res.json()) as BoardData;
        if (mine !== generation.current) return;
        setParts((old) => new Map(old).set(index, data));
        setError(null);
      } catch {
        if (mine !== generation.current) return;
        asked.current.delete(index);
        setError("Some dates could not be loaded. Check your connection.");
      } finally {
        setLoading((n) => n - 1);
      }
    },
    [channel, start, totalDays],
  );

  /** Read everything loaded so far again; what is on screen stays until then. */
  const reload = React.useCallback(async () => {
    generation.current++;
    const all = [...asked.current];
    await Promise.all(all.map(load));
  }, [load]);

  const first = React.useRef(true);
  React.useEffect(() => {
    if (first.current) first.current = false;
    else void reload();
  }, [reload]);

  // Another person's change shows when one comes back to the tab.
  React.useEffect(() => {
    const onShow = () => document.visibilityState === "visible" && void reload();
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [reload]);

  const need = React.useCallback(
    (from: string, to: string) => {
      const a = Math.floor(daysBetween(start, from) / PART_DAYS);
      const b = Math.floor(daysBetween(start, to) / PART_DAYS);
      for (let i = a; i <= b; i++) if (!asked.current.has(i)) void load(i);
    },
    [load, start],
  );

  const store = React.useMemo(() => new BoardStore([...parts.values()]), [parts]);
  return { store, start, end, totalDays, need, reload, loading: loading > 0, error };
}
