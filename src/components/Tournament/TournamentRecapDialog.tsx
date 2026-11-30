"use client";
import React from "react";
import { useDispatch, useSelector } from "react-redux";
import { uiStateActions } from "@/store";
import { Dialog, PlayerScore, RestartGameButton } from "@/src/components";
import Image from "next/image";
import { requireChampion, requireTeamStats } from "@/src/functions";
import { ACCENT_COLOR } from "@/src/constants";
import { RootState } from "@/store/store";

export const TournamentRecapDialog: React.FC = () => {
  const dispatch = useDispatch();

  const isRecapDialogOpen = useSelector(
    (state: RootState) => state.uiState.isRecapDialogOpen
  );
  const teamStatsObject = useSelector(
    (state: RootState) => state.teamStats.teamStats
  );
  const confArrs = useSelector(
    (state: RootState) => state.teamStats.conferenceArrays
  );
  const championSlots = useSelector(
    (state: RootState) => state.tournament.champion
  );
  const pickedChampionSlots = useSelector(
    (state: RootState) => state.tournamentPlayersPicks.picks.champion
  );
  // The recap opens only after the tournament is played and every pick is made.
  const championObj = requireChampion(championSlots);
  const playerPickChampion = requireChampion(pickedChampionSlots).team;

  const onCloseRecapDialogHandler = () => {
    dispatch(uiStateActions.toggleRecapDialog());
  };

  const championStats = requireTeamStats(
    teamStatsObject,
    confArrs,
    championObj.team
  );
  const championPrimaryColor = championStats["primary-color"];
  const championLogo = championStats.logo;

  return (
    <Dialog
      isOpen={isRecapDialogOpen}
      onClose={onCloseRecapDialogHandler}
      dialogBackgroundColor={championPrimaryColor}
      ariaLabel="Tournament recap"
    >
      <h3 className="text-center" style={{ color: ACCENT_COLOR }}>
        We Have a New Champ
      </h3>
      <div className="flex flex-col justify-start items-center gap-4">
        <h4 style={{ color: ACCENT_COLOR }}>#{championObj.seed} Seed</h4>
        <div
          className="p-8 rounded-md"
          style={{ backgroundColor: ACCENT_COLOR }}
        >
          <Image
            src={championLogo}
            alt="Champion's Logo"
            width={200}
            height={200}
          />
        </div>
      </div>
      <h4 className="leading-7 text-center" style={{ color: ACCENT_COLOR }}>
        {championObj.team === playerPickChampion
          ? "And You're a Genius for Picking Them!"
          : `Not sure why you picked ${playerPickChampion}`}
      </h4>
      <PlayerScore />
      <RestartGameButton />
    </Dialog>
  );
};
