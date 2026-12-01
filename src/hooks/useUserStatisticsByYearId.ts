import type { getUserTotalStatsByYearId } from "@/application/useCases";
import { useApiQuery, type ResultOf } from "./useApiQuery";

export function useUserStatisticsByYearId(userId: string | undefined, yearId: string) {
  const {
    data,
    isLoading: isLoadingUserStatisticsByYearId,
    isError: isUserStatisticsError,
  } = useApiQuery<
    ResultOf<typeof getUserTotalStatsByYearId>
  >(
    ["userStatisticsByYearId", userId, yearId],
    `/api/user-statistics/${userId}/${yearId}`,
    "fetch user statistics by year id",
    { enabled: !!userId && !!yearId },
  );

  const highScore = data?.high_score;
  const lowScore = data?.low_score;
  const averageScore = data?.average_score;
  const totalBrackets = data?.total_brackets;
  const totalPicks = data?.total_picks;
  const totalCorrectPicks = data?.total_correct_picks;
  const correctPickPercentage = data?.correct_pick_percentage;
  const lastThreeBracketAverage = data?.last_three_average_score;
  const lastTenBracketAverage = data?.last_ten_average_score;
  const totalFirstRoundUpsetsPicked = data?.total_first_round_upsets_picked;
  const totalFirstRoundUpsetsCorrect = data?.total_first_round_upsets_correct;
  const firstRoundUpsetsCorrectPercentage =
    data?.first_round_upsets_correct_percentage;
  const championCorrectPercentage = data?.champion_correct_percentage;
  const finalFourCorrectPercentage = data?.final_four_correct_percentage;
  const eliteEightCorrectPercentage = data?.elite_eight_correct_percentage;
  const sweetSixteenCorrectPercentage = data?.sweet_sixteen_correct_percentage;
  const roundTwoCorrectPercentage = data?.round_two_correct_percentage;
  const roundOneCorrectPercentage = data?.round_one_correct_percentage;
  const topPickedChampionId = data?.top_picked_champion_id;
  const totalTopPickedChampionPicks = data?.total_top_picked_champion_picks;
  const topPickedConferenceId = data?.top_picked_conference_id;
  const totalTopPickedConferencePicks = data?.total_top_picked_conference_picks;

  // The route answers null when the player has no stats row for the year yet:
  // no bracket in it, or user_total_stats (refreshed every 30 minutes) has not
  // counted their brackets yet. A failed query is isUserStatisticsError, not this.
  const noStatsForYear = data === null;

  return {
    isLoadingUserStatisticsByYearId,
    noStatsForYear,
    isUserStatisticsError,
    highScore,
    lowScore,
    averageScore,
    totalBrackets,
    totalPicks,
    totalCorrectPicks,
    correctPickPercentage,
    lastThreeBracketAverage,
    lastTenBracketAverage,
    totalFirstRoundUpsetsPicked,
    totalFirstRoundUpsetsCorrect,
    firstRoundUpsetsCorrectPercentage,
    championCorrectPercentage,
    finalFourCorrectPercentage,
    eliteEightCorrectPercentage,
    sweetSixteenCorrectPercentage,
    roundTwoCorrectPercentage,
    roundOneCorrectPercentage,
    topPickedChampionId,
    totalTopPickedChampionPicks,
    topPickedConferenceId,
    totalTopPickedConferencePicks,
  };
}
