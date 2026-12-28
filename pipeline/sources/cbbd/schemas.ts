// The fields we read from CollegeBasketballData.com (OpenAPI spec v1.35). zod drops the rest.
import { z } from "zod";

export const cbbdInfoSchema = z.object({
  tierName: z.string(),
  monthlyLimit: z.number().nullable(),
  remainingCalls: z.number().nullable(),
  usedCalls: z.number().nullable(),
  resetAt: z.string(),
});

export const cbbdTeamSchema = z.object({
  id: z.number().int(),
  school: z.string(),
  mascot: z.string().nullable(),
  primaryColor: z.string().nullable(),
  secondaryColor: z.string().nullable(),
  conferenceId: z.number().int().nullable(),
  conference: z.string().nullable(),
});

export const cbbdTeamsSchema = z.array(cbbdTeamSchema);

export const cbbdConferenceSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  abbreviation: z.string(),
  shortName: z.string(),
});

export const cbbdConferencesSchema = z.array(cbbdConferenceSchema);

// Enums on purpose: a renamed value must fail the run, not quietly drop games.
export const cbbdGameSchema = z.object({
  id: z.number().int(),
  startDate: z.iso.datetime(),
  seasonType: z.enum(["preseason", "regular", "postseason"]),
  status: z.enum(["scheduled", "in_progress", "final", "postponed", "cancelled"]),
  neutralSite: z.boolean(),
  homeTeamId: z.number().int(),
  awayTeamId: z.number().int(),
  homePoints: z.number().nullable(),
  awayPoints: z.number().nullable(),
});

export const cbbdGamesSchema = z.array(cbbdGameSchema);

const count = z.number().nullable();
const shots = z.object({ made: count, attempted: count });

export const cbbdBoxScoreSideSchema = z.object({
  fieldGoals: shots,
  twoPointFieldGoals: shots,
  threePointFieldGoals: shots,
  freeThrows: shots,
  /** Both include team rebounds, which no player is credited with. */
  rebounds: z.object({ offensive: count, defensive: count }),
  turnovers: z.object({ total: count }),
  fouls: z.object({ total: count }),
  possessions: count,
});

/** One team's side of a game: each game has two rows. */
export const cbbdTeamBoxScoreSchema = z.object({
  gameId: z.number().int(),
  teamId: z.number().int(),
  opponentId: z.number().int(),
  startDate: z.iso.datetime(),
  teamStats: cbbdBoxScoreSideSchema,
  opponentStats: cbbdBoxScoreSideSchema,
});

export const cbbdTeamBoxScoresSchema = z.array(cbbdTeamBoxScoreSchema);

export type CbbdInfo = z.infer<typeof cbbdInfoSchema>;
export type CbbdTeam = z.infer<typeof cbbdTeamSchema>;
export type CbbdConference = z.infer<typeof cbbdConferenceSchema>;
export type CbbdGame = z.infer<typeof cbbdGameSchema>;
export type CbbdBoxScoreSide = z.infer<typeof cbbdBoxScoreSideSchema>;
export type CbbdTeamBoxScore = z.infer<typeof cbbdTeamBoxScoreSchema>;
