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

export type CbbdInfo = z.infer<typeof cbbdInfoSchema>;
export type CbbdTeam = z.infer<typeof cbbdTeamSchema>;
export type CbbdConference = z.infer<typeof cbbdConferenceSchema>;
