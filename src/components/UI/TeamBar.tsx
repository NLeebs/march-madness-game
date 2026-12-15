"use client";
import React from "react";
import { useSelector } from "react-redux";
import { TournamentRound } from "@/types";
import { hasReplayStarted, isSeasonPhase, RootState } from "@/store";
import Image from "next/image";
import { PingNotification } from "@/src/components";
import {
  ALL_PLAYIN_PLACEHOLDERS,
  PLAYIN_PLACEHOLDERS,
  requirePlayinMatchups,
  requireTeamStats,
} from "@/src/functions";
import { NON_CTA_BUTTON_COLOR } from "@/src/constants/CONSTANTS";

interface TeamBarProps {
  team: string;
  round?: TournamentRound | "playin";
  score?: number;
  win?: boolean;
}

export const TeamBar: React.FC<TeamBarProps> = ({
  team,
  round,
  score,
  win,
}) => {
  const phase = useSelector((state: RootState) => state.appState.phase);
  const teamStats = useSelector(
    (state: RootState) => state.teamStats.teamStats
  );
  const confArrs = useSelector(
    (state: RootState) => state.teamStats.conferenceArrays
  );
  const regularSeasonRecords = useSelector(
    (state: RootState) => state.regularSeasonRecords.records
  );
  const tournamentTeamsArr = useSelector(
    (state: RootState) => state.tournament.tournamentTeams
  );
  const roundOneMatchups = useSelector(
    (state: RootState) => state.tournament.roundOneMatchups
  );
  const playinTeamsObj = useSelector(
    (state: RootState) => state.tournament.playinTeams
  );

  let isPlayin;
  let teamLogoPath: string | undefined;
  if (ALL_PLAYIN_PLACEHOLDERS.includes(team)) {
    isPlayin = true;
  } else if (team !== "") {
    isPlayin = false;
    teamLogoPath = requireTeamStats(teamStats, confArrs, team).logo;
  }
  // Set exactly when the team is a play-in placeholder.
  const playinTeamMatchups = isPlayin
    ? requirePlayinMatchups(roundOneMatchups)
    : null;

  let teamBarClasses,
    teamBarNameClasses = "";
  if (
    phase === "selectionSunday" &&
    (tournamentTeamsArr.includes(team) ||
      playinTeamsObj.elevenSeeds.includes(team) ||
      playinTeamsObj.sixteenSeeds.includes(team))
  )
    teamBarClasses = `animate-pulse`;

  return (
    <div
      data-testid="team-bar"
      data-team={team}
      className={`w-full relative flex justify-between items-center
        ${round === "champion" && team !== "" ? "flex-col gap-2" : "flex-row"} 
        ${teamBarClasses}`}
    >
      {/* Optional Champion Heading */}
      {round === "champion" && team !== "" && (
        <div
          className="uppercase font-bold"
          style={{
            color:
              !ALL_PLAYIN_PLACEHOLDERS.includes(team)
                ? NON_CTA_BUTTON_COLOR
                : "#000",
          }}
        >
          Champion
        </div>
      )}

      <div
        className={`flex justify-between items-center gap-2 leading-4
          ${round === "champion" ? "flex-col p-8 rounded-md" : "flex-row"} 
        `}
        style={{
          backgroundColor:
            round === "champion" && team !== ""
              ? NON_CTA_BUTTON_COLOR
              : "transparent",
          opacity: round === "champion" ? 1 : 1,
        }}
      >
        {/* Team Logo */}
        {isPlayin ||
          (team !== "" && teamLogoPath !== undefined && (
            <div className="">
              <Image
                src={teamLogoPath}
                alt="Team Logo"
                width={round === "champion" ? 64 : 32}
                height={round === "champion" ? 64 : 32}
              />
            </div>
          ))}

        {/* Team Name and Playin Game Placeholders */}
        <div
          className={`${round && "text-center leading-6"} ${
            win && "font-bold"
          } ${teamBarNameClasses}`}
        >
          {isPlayin || team}

          {playinTeamMatchups &&
            team === PLAYIN_PLACEHOLDERS.elevenSeeds[0] &&
            round !== "champion" &&
            `${playinTeamMatchups.elevenSeeds[0][0].team}/${playinTeamMatchups.elevenSeeds[0][1].team}`}
          {playinTeamMatchups &&
            team === PLAYIN_PLACEHOLDERS.elevenSeeds[1] &&
            round !== "champion" &&
            `${playinTeamMatchups.elevenSeeds[1][0].team}/${playinTeamMatchups.elevenSeeds[1][1].team}`}
          {playinTeamMatchups &&
            team === PLAYIN_PLACEHOLDERS.sixteenSeeds[0] &&
            round !== "champion" &&
            `${playinTeamMatchups.sixteenSeeds[0][0].team}/${playinTeamMatchups.sixteenSeeds[0][1].team}`}
          {playinTeamMatchups &&
            team === PLAYIN_PLACEHOLDERS.sixteenSeeds[1] &&
            round !== "champion" &&
            `${playinTeamMatchups.sixteenSeeds[1][0].team}/${playinTeamMatchups.sixteenSeeds[1][1].team}`}

          {playinTeamMatchups &&
            team === PLAYIN_PLACEHOLDERS.elevenSeeds[0] &&
            round === "champion" &&
            `${playinTeamMatchups.elevenSeeds[0][0].team}`}
          {playinTeamMatchups &&
            team === PLAYIN_PLACEHOLDERS.elevenSeeds[1] &&
            round === "champion" &&
            `${playinTeamMatchups.elevenSeeds[1][0].team}`}
          {playinTeamMatchups &&
            team === PLAYIN_PLACEHOLDERS.sixteenSeeds[0] &&
            round === "champion" &&
            `${playinTeamMatchups.sixteenSeeds[0][0].team}`}
          {playinTeamMatchups &&
            team === PLAYIN_PLACEHOLDERS.sixteenSeeds[1] &&
            round === "champion" &&
            `${playinTeamMatchups.sixteenSeeds[1][0].team}`}

          {isPlayin && round === "champion" && <br />}
          {isPlayin && round === "champion" && "OR"}
          {isPlayin && round === "champion" && <br />}

          {playinTeamMatchups &&
            team === PLAYIN_PLACEHOLDERS.elevenSeeds[1] &&
            round === "champion" &&
            `${playinTeamMatchups.elevenSeeds[1][1].team}`}
          {playinTeamMatchups &&
            team === PLAYIN_PLACEHOLDERS.elevenSeeds[0] &&
            round === "champion" &&
            `${playinTeamMatchups.elevenSeeds[0][1].team}`}
          {playinTeamMatchups &&
            team === PLAYIN_PLACEHOLDERS.sixteenSeeds[0] &&
            round === "champion" &&
            `${playinTeamMatchups.sixteenSeeds[0][1].team}`}
          {playinTeamMatchups &&
            team === PLAYIN_PLACEHOLDERS.sixteenSeeds[1] &&
            round === "champion" &&
            `${playinTeamMatchups.sixteenSeeds[1][1].team}`}
        </div>
      </div>

      <div
        data-testid="team-record"
        className={`${isSeasonPhase(phase) && "min-w-50"} ${
          win && "font-bold"
        }`}
      >
        {isSeasonPhase(phase) &&
          `${regularSeasonRecords[team]?.wins}-${regularSeasonRecords[team]?.losses}`}
        {hasReplayStarted(phase) && score}
      </div>

      {phase === "selectionSunday" &&
        (tournamentTeamsArr.includes(team) ||
          playinTeamsObj.elevenSeeds.includes(team) ||
          playinTeamsObj.sixteenSeeds.includes(team)) && (
          <PingNotification
            icon={regularSeasonRecords[team].confChampion ? "trophy" : "check"}
          />
        )}
    </div>
  );
};
