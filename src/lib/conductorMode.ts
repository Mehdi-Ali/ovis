import { useCallback, useEffect, useState } from "react";
import { NAV_KEY } from "./deepLink.ts";
import { pageAddress, pageSearch } from "./pageQuery.ts";

// Fork code, local patch: Conductor dashboard. The same `app` parameter the inbox mode uses, with its own value.
const PARAM = "app";
const CONDUCTOR = "conductor";

export function conductorAddress(search: string): boolean {
  return new URLSearchParams(search).get(PARAM) === CONDUCTOR;
}

export function withConductorAddress(search: string, on: boolean): string {
  const query = new URLSearchParams(search);
  if (on) query.set(PARAM, CONDUCTOR);
  else if (query.get(PARAM) === CONDUCTOR) query.delete(PARAM);
  const text = query.toString();
  return text ? `?${text}` : "";
}

export interface ConductorMode {
  on: boolean;
  enter(): void;
  leave(): void;
}

export function useConductorMode(): ConductorMode {
  const [on, setOn] = useState(() => conductorAddress(pageSearch()));
  useEffect(() => {
    const onPop = (): void => setOn(conductorAddress(pageSearch()));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const go = useCallback((next: boolean): void => {
    const search = withConductorAddress(pageSearch(), next);
    if (search !== pageSearch()) window.history.pushState({ [NAV_KEY]: true }, "", pageAddress(window.location.pathname, search, window.location.hash));
    setOn(next);
  }, []);
  const enter = useCallback((): void => go(true), [go]);
  const leave = useCallback((): void => go(false), [go]);
  return { on, enter, leave };
}
