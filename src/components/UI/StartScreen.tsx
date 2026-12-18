"use client";
import React, { useState, useEffect } from "react";
import { useSelector, useDispatch } from "react-redux";
import { StartButton, SelectField } from "@/src/components/UI";
import {
  regularSeasonRecordActions,
  RootState,
  teamScheduleActions,
  teamStatsActions,
  appStateActions,
} from "@/store";
import {
  useYears,
  useTeamStatistics,
  useTournamentScoringRules,
} from "@/src/hooks";

export const StartScreen = () => {
  const phase = useSelector((state: RootState) => state.appState.phase);
  const teamScheduleObj = useSelector((state: RootState) => state.teamSchedule);
  const isAppLoading = useSelector(
    (state: RootState) => state.appState.loading
  );
  const dispatch = useDispatch();

  const tournamentYearId = useSelector(
    (state: RootState) => state.tournament.yearId
  );
  // The player's pick; "" until they make one. A new game (the tournament year clearing or
  // changing) starts again from the latest year.
  const [pickedYearId, setPickedYearId] = useState<string>("");
  const [pickFor, setPickFor] = useState(tournamentYearId);
  if (pickFor !== tournamentYearId) {
    setPickFor(tournamentYearId);
    setPickedYearId("");
  }

  const { data: years, isLoading: isLoadingYears } = useYears();
  const latestYearId = years?.length ? years[years.length - 1].id : "";
  // The pick wins over the tournament year: a restart sets that year to the latest while this
  // screen shows, and the player can still pick another.
  const selectedYearId = pickedYearId || tournamentYearId || latestYearId;

  const {
    data: tournamentScoringRuleData,
    isLoading: isLoadingTournamentScoringRuleId,
  } = useTournamentScoringRules(selectedYearId);

  const { data: teamStats, isLoading: isLoadingTeamStats } =
    useTeamStatistics(selectedYearId);

  useEffect(() => {
    if (!tournamentYearId) dispatch(appStateActions.loadingStarted());
  }, [tournamentYearId, dispatch]);

  useEffect(() => {
    if (teamStats) {
      dispatch(teamStatsActions.addToStateFromDB(teamStats));
      dispatch(teamStatsActions.addConferenceArrays(teamStats));
      dispatch(teamScheduleActions.teamScheduleConfig(teamStats));
      dispatch(regularSeasonRecordActions.regularSeasonRecordConfig(teamStats));
    }
  }, [teamStats, dispatch]);

  const handleSelectYear = (year: string) => {
    setPickedYearId(year);
    dispatch(appStateActions.loadingStarted());
  };

  useEffect(() => {
    if (teamScheduleObj.teamArray.length > 0)
      dispatch(appStateActions.loadingComplete());
  }, [dispatch, teamScheduleObj.teamArray]);

  return (
    <div className="w-screen h-[calc(100vh-5rem)] pb-4 flex flex-col justify-center items-center">
      <div
        className={`flex flex-col items-center transition-opacity duration-500 ${
          phase === "startExit" && "opacity-0"
        }`}
      >
        <h1>Madness</h1>
        <h2 className="pb-4">The Game</h2>
        <SelectField
          label="Select the tournament year"
          popupLabel="Year"
          placeholder="Select Year"
          value={selectedYearId}
          options={
            years?.map((year) => ({ label: String(year.year), value: year.id })) || []
          }
          onValueChange={handleSelectYear}
          containerClassName="pr-4 pl-4 mb-8"
          selectClassName="w-36 bg-white"
        />
      </div>
      <StartButton
        yearId={selectedYearId}
        tournamentScoringRuleId={
          // "" is the store's own "not set" value
          tournamentScoringRuleData?.tournamentScoringRuleId ?? ""
        }
        isLoading={
          isLoadingYears ||
          isLoadingTournamentScoringRuleId ||
          isLoadingTeamStats ||
          isAppLoading 
        }
      />
    </div>
  );
};
