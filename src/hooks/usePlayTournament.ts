import { useIsMutating, useMutation } from "@tanstack/react-query";
import { isRateLimitError } from "@/utils/errorHandling";
import { playTournamentPost } from "@/src/utils";

const PLAY_TOURNAMENT_KEY = ["playTournament"];

/** Plays the tournament on the server. A failed request throws to the error boundary, except a 429, which the button shows as a toast. */
export const usePlayTournament = () =>
  useMutation({
    mutationKey: PLAY_TOURNAMENT_KEY,
    mutationFn: playTournamentPost,
    throwOnError: (error) => !isRateLimitError(error),
  });

/** True while the picks are being sent, so the bracket can lock them. */
export const useIsPlayingTournament = () =>
  useIsMutating({ mutationKey: PLAY_TOURNAMENT_KEY }) > 0;
