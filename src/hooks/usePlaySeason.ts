import { useEffect, useRef } from "react";
import { useDispatch } from "react-redux";
import { useMutation, useMutationState } from "@tanstack/react-query";
import { toast } from "sonner";
import type { PlaySeasonResult } from "@/application/useCases/season/PlaySeason";
import { appStateActions } from "@/store";
import { isRateLimitError } from "@/utils/errorHandling";
import { playSeasonPost } from "@/src/utils/playSeasonPost";
import { rateLimitMessage } from "@/src/utils/rateLimitMessage";

const PLAY_SEASON_KEY = ["playSeason"];

interface UsePlaySeasonOptions {
  /**
   * Runs when the season arrives, even if the calling component has unmounted
   * by then (the start screen goes away before a slow response). Callbacks
   * passed to mutate() would be skipped in that case. A throw here fails the
   * mutation, so it reaches the error boundary like a failed request.
   */
  onSuccess?: (result: PlaySeasonResult) => void;
}

/**
 * Plays the regular season on the server. A failed request throws to the error
 * boundary, except a 429, which useRecoverFromSeasonRateLimit handles.
 */
export const usePlaySeason = ({ onSuccess }: UsePlaySeasonOptions = {}) =>
  useMutation({
    mutationKey: PLAY_SEASON_KEY,
    mutationFn: playSeasonPost,
    throwOnError: (error) => !isRateLimitError(error),
    onSuccess,
  });

/**
 * Rethrows a failed season request during render, so the error boundary shows
 * the crash screen. throwOnError only reaches components that are still
 * observing the mutation; the start screen is gone a second after Start, so
 * the game (App) calls this to catch a failure that comes later. A 429 is not
 * a crash: useRecoverFromSeasonRateLimit handles it.
 */
export const useRethrowPlaySeasonError = (): void => {
  const errors = useMutationState({
    filters: { mutationKey: PLAY_SEASON_KEY },
    select: (mutation) => mutation.state.error,
  });
  // The latest request is the current game's.
  const latest = errors[errors.length - 1];
  if (latest && !isRateLimitError(latest)) throw latest;
};

/**
 * A rate-limited season request (429) sends the player back to the start
 * screen with a toast, whether it arrives during the transition or after the
 * start screen is gone. The game (App) calls this; it is the only place that
 * toasts the season's 429, so the player sees it once.
 */
export const useRecoverFromSeasonRateLimit = (): void => {
  const dispatch = useDispatch();
  const requests = useMutationState({
    filters: { mutationKey: PLAY_SEASON_KEY },
    select: (mutation) => ({
      error: mutation.state.error,
      submittedAt: mutation.state.submittedAt,
    }),
  });
  // The latest request is the current game's.
  const latest = requests[requests.length - 1];
  const error = latest?.error;
  const submittedAt = latest?.submittedAt;
  const handledRef = useRef<number | null>(null);

  useEffect(() => {
    if (submittedAt === undefined || !isRateLimitError(error)) return;
    if (handledRef.current === submittedAt) return;
    handledRef.current = submittedAt;
    toast(rateLimitMessage(error));
    // Clears every phase flag (loading too); the team stats are already loaded.
    dispatch(appStateActions.activateStartScreen());
    // Defensive: activateStartScreen already clears loading; keep it explicit.
    dispatch(appStateActions.loadingComplete());
  }, [error, submittedAt, dispatch]);
};
