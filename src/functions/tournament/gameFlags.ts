import type { GameFlags } from "@/types";

/** The flags that happened: a key is present only for a real overtime or buzzer beater. */
export const happenedFlags = ({
  overtimes = 0,
  buzzerBeater = false,
}: Partial<GameFlags>): Partial<GameFlags> => ({
  ...(overtimes > 0 && { overtimes }),
  ...(buzzerBeater && { buzzerBeater }),
});
