// React face of westack-dc.ts: the equip catalogue loads once per mount
// (the FIN import is static during a session), the selected equip's points
// poll while — and only while — a panel is actually showing them.
import { useEffect, useState } from "react";

import {
  fetchWestackDcEquips,
  fetchWestackEquipPoints,
  type WestackDcEquip,
  type WestackPoint,
} from "./westack-dc";

const POINTS_POLL_MS = 3_000;
const CATALOGUE_RETRY_MS = 5_000;

export type WestackDcCatalogue = {
  //! bimElementId → equip; empty until loaded, and stays empty on error.
  byElementId: Map<number, WestackDcEquip>;
  error: boolean;
};

export function useWestackDcEquips(): WestackDcCatalogue {
  const [state, setState] = useState<WestackDcCatalogue>({
    byElementId: new Map(),
    error: false,
  });
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const load = () => {
      fetchWestackDcEquips()
        .then((equips) => {
          if (cancelled) return;
          setState({
            byElementId: new Map(equips.map((e) => [e.bimElementId, e])),
            error: false,
          });
        })
        .catch(() => {
          if (cancelled) return;
          // Keep retrying: a failed first fetch is routinely a dev server
          // mid-restart or an expired token being replaced, not a terminal
          // state — latching the error here bricked the panel for the whole
          // session.
          setState({ byElementId: new Map(), error: true });
          timer = window.setTimeout(load, CATALOGUE_RETRY_MS);
        });
    };
    load();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);
  return state;
}

export type WestackPointsState = {
  //! null while the first fetch for this equip is in flight.
  points: WestackPoint[] | null;
  error: boolean;
};

export function useWestackEquipPoints(equipId: string | null): WestackPointsState {
  const [state, setState] = useState<WestackPointsState>({ points: null, error: false });
  useEffect(() => {
    setState({ points: null, error: false });
    if (!equipId) return;
    let cancelled = false;
    let timer: number | undefined;
    const tick = () => {
      fetchWestackEquipPoints(equipId)
        .then((points) => {
          if (cancelled) return;
          setState({ points, error: false });
          timer = window.setTimeout(tick, POINTS_POLL_MS);
        })
        .catch(() => {
          if (cancelled) return;
          // Keep the last good rows on a failed poll; only flag the fault.
          setState((prev) => ({ points: prev.points, error: true }));
          timer = window.setTimeout(tick, POINTS_POLL_MS);
        });
    };
    tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [equipId]);
  return state;
}
