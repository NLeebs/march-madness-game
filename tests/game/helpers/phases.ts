import { appStateActions } from "@/store";
import type { AppStore } from "@/store";

/**
 * Moves a fresh store (still on the start screen) into the regular season, the way
 * Start does. The season's replay ends in Selection Sunday only from there.
 */
export function enterRegularSeason(store: AppStore): void {
  store.dispatch(appStateActions.activateStartExit());
  store.dispatch(appStateActions.activateSeasonEnter());
  store.dispatch(appStateActions.activateRegularSeason());
}
