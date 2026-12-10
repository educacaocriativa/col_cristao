"use client";

import { useEffect, useRef, useState } from "react";

interface QueryState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

function sameDeps(a: unknown[], b: unknown[]): boolean {
  return a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Erro desconhecido.";
}

export function useQuery<T>(
  fetcher: (() => Promise<T>) | null,
  deps: unknown[] = []
): QueryState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(fetcher !== null);
  const [error, setError] = useState<string | null>(null);
  const counter = useRef(0);

  // Deps mudaram: já marca "carregando" neste render, sem esperar o efeito.
  const [prevDeps, setPrevDeps] = useState(deps);
  if (!sameDeps(prevDeps, deps)) {
    setPrevDeps(deps);
    setLoading(fetcher !== null);
    setError(null);
  }

  // Só a resposta mais recente vale (seq); o estado muda quando ela chega.
  function start(fn: () => Promise<T>): Promise<void> {
    const seq = ++counter.current;
    return fn().then(
      (result) => { if (seq === counter.current) { setData(result); setLoading(false); } },
      (err) => { if (seq === counter.current) { setError(errorMessage(err)); setLoading(false); } },
    );
  }

  useEffect(() => {
    if (!fetcher) return;
    const seq = ++counter.current;
    fetcher().then(
      (result) => { if (seq === counter.current) { setData(result); setLoading(false); } },
      (err) => { if (seq === counter.current) { setError(errorMessage(err)); setLoading(false); } },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  function refetch(): Promise<void> {
    if (!fetcher) { setLoading(false); return Promise.resolve(); }
    setLoading(true);
    setError(null);
    return start(fetcher);
  }

  return { data, loading, error, refetch };
}
