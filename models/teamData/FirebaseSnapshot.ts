import { z } from "zod";
import { ConferenceMapSchema } from "./ConferenceMap";

export const FirebaseSnapshotSchema = z.record(z.string(), ConferenceMapSchema);
export type FirebaseSnapshot = z.infer<typeof FirebaseSnapshotSchema>;
