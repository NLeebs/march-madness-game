"use client";
import React, { useMemo } from "react";
import {
  useConference,
  useUserBracketsByYearId,
  useTeam,
  useTopPickedTeamsByUser,
  useUserStatisticsByYearId,
} from "@/src/hooks";
import {
  LoadingBasketball,
  StatBubble,
  StatList,
  UserBracketChart,
  statTrend,
} from "@/src/components";
import { PRIMARY_COLOR } from "@/src/constants";

interface UserStatsDashboardProps {
  userId: string | undefined;
  yearId: string;
}

export const UserStatsDashboard: React.FC<UserStatsDashboardProps> = ({
  userId,
  yearId,
}) => {
  const {
    data: userBrackets,
    isLoading: isLoadingUserBracketsByYearId,
    isError: isUserBracketsError,
  } = useUserBracketsByYearId(userId, yearId);

  const userBracketChartData = useMemo(() => {
    return userBrackets?.map((bracket) => ({
      score: bracket.score,
      created_at: bracket.created_at,
    }));
  }, [userBrackets]);

  const {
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
    totalFirstRoundUpsetsPicked,
    totalFirstRoundUpsetsCorrect,
    firstRoundUpsetsCorrectPercentage,
    lastTenBracketAverage,
    lastThreeBracketAverage,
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
  } = useUserStatisticsByYearId(userId, yearId);

  const { data: topPickedChampion, isLoading: isLoadingTopPickedChampion } =
    useTeam(topPickedChampionId);

  const { data: topPickedTeams, isLoading: isLoadingTopPickedTeams } =
    useTopPickedTeamsByUser(userId, yearId);

  const { data: topPickedConference, isLoading: isLoadingTopPickedConference } =
    useConference(topPickedConferenceId);

  const isLoading =
    !userId ||
    !yearId ||
    isLoadingUserBracketsByYearId ||
    isLoadingUserStatisticsByYearId ||
    isLoadingTopPickedChampion ||
    isLoadingTopPickedConference ||
    isLoadingTopPickedTeams;

  return (
    <div className="w-full py-4 px-8 max-w-screen-2xl mx-auto">
      {isLoading ? (
        <LoadingBasketball size={150} />
      ) : (
        <>
          <div className="w-full flex sm:flex-row flex-col gap-4">
            <div className="w-full flex flex-col gap-4">
              {isUserBracketsError ? (
                <div className="w-full h-full flex justify-center items-center">
                  <p>Couldn&apos;t load your brackets. Please try again later.</p>
                </div>
              ) : userBrackets ? (
                <UserBracketChart
                  bracketData={userBracketChartData ?? []}
                  lineColor={PRIMARY_COLOR}
                />
              ) : (
                <div className="w-full h-full flex justify-center items-center">
                  <p>Play some games!</p>
                </div>
              )}
              {isUserStatisticsError ? (
                <div className="w-full flex justify-center items-center p-8 bg-blue-50 rounded-md">
                  <p>Couldn&apos;t load your stats. Please try again later.</p>
                </div>
              ) : noStatsForYear ? (
                <div className="w-full flex justify-center items-center p-8 bg-blue-50 rounded-md">
                  {/* user_total_stats refreshes every 30 minutes, so a new bracket has no stats at first.
                      If the brackets query failed we can't tell which case this is. */}
                  <p>
                    {isUserBracketsError
                      ? "No stats for this year yet"
                      : userBrackets?.length
                        ? "Your stats for this year will show up within 30 minutes"
                        : "No brackets for this year yet"}
                  </p>
                </div>
              ) : (
                <div className="w-full flex flex-col gap-4">
                  <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 bg-blue-50 rounded-md">
                    <StatBubble statLabel="High Score" stat={highScore} />
                    <StatBubble statLabel="Low Score" stat={lowScore} />
                    <StatBubble statLabel="Average Score" stat={averageScore} />
                  </div>
                  <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 bg-blue-50 rounded-md">
                    <StatBubble
                      statLabel="Number of Brackets"
                      stat={totalBrackets}
                    />
                    <StatBubble
                      statLabel="Last Three Average"
                      stat={lastThreeBracketAverage}
                      trend={statTrend(lastThreeBracketAverage, averageScore)}
                    />
                    <StatBubble
                      statLabel="Last Ten Average"
                      stat={lastTenBracketAverage}
                      trend={statTrend(lastTenBracketAverage, averageScore)}
                    />
                  </div>
                  <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 bg-blue-50 rounded-md">
                    <StatBubble statLabel="Total Picks" stat={totalPicks} />
                    <StatBubble
                      statLabel="Correct Picks"
                      stat={totalCorrectPicks}
                    />
                    <StatBubble
                      statLabel="Correct Pick %"
                      stat={correctPickPercentage}
                      percentage
                    />
                  </div>
                  <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 bg-blue-50 rounded-md">
                    <StatBubble
                      statLabel="Picked 1st Round Upsets"
                      stat={totalFirstRoundUpsetsPicked}
                    />
                    <StatBubble
                      statLabel="Correct 1st Round Upsets"
                      stat={totalFirstRoundUpsetsCorrect}
                    />
                    <StatBubble
                      statLabel="Correct Upset %"
                      stat={firstRoundUpsetsCorrectPercentage}
                      percentage
                    />
                  </div>
                  <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 bg-blue-50 rounded-md">
                    <StatBubble
                      statLabel="Champion Pick %"
                      stat={championCorrectPercentage}
                      percentage
                      className="hidden sm:flex"
                    />
                    <StatBubble
                      statLabel="Final Four Pick %"
                      stat={finalFourCorrectPercentage}
                      percentage
                      className="hidden sm:flex"
                    />
                    <StatBubble
                      statLabel="Elite Eight Pick %"
                      stat={eliteEightCorrectPercentage}
                      percentage
                      className="hidden sm:flex"
                    />
                    <StatBubble
                      statLabel="Sweet Sixteen Pick %"
                      stat={sweetSixteenCorrectPercentage}
                      percentage
                      className="hidden sm:flex"
                    />
                    <StatBubble
                      statLabel="Round Two Pick %"
                      stat={roundTwoCorrectPercentage}
                      percentage
                      className="hidden sm:flex"
                    />
                    <StatBubble
                      statLabel="Round One Pick %"
                      stat={roundOneCorrectPercentage}
                      percentage
                      className="hidden sm:flex"
                    />
                  </div>
                </div>
              )}
            </div>
            <div className="flex flex-col gap-4">
              <StatList
                title="Top Picked Teams"
                statLabel="Picks"
                stats={topPickedTeams?.map((team) => ({
                  team: team.team_name,
                  teamLogoRoute: team.team_logo,
                  stat: team.pick_count,
                }))}
              />
              {!noStatsForYear && !isUserStatisticsError && (
                <>
                  <StatList
                    title="Top Picked Champion"
                    statLabel="Picks"
                    stats={[
                      {
                        team: topPickedChampion?.name,
                        teamLogoRoute: topPickedChampion?.team_logo,
                        stat: totalTopPickedChampionPicks ?? 0,
                      },
                    ]}
                  />
                  <StatList
                    title="Top Picked Conference"
                    statLabel="Picks"
                    stats={[
                      {
                        team: topPickedConference?.conference,
                        teamLogoRoute: topPickedConference?.conference_logo,
                        stat: totalTopPickedConferencePicks ?? 0,
                      },
                    ]}
                  />
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
