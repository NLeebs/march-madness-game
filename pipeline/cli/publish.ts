// Releases a held draft: the owner's override for the checks that hold one. Dry run unless --write.
// Run: npm run stats:publish -- --snapshot <id> [--final] [--local] [--write] [--confirm-project <ref>]
import { TeamStatSnapshotRepository } from "@/infrastructure/db/TeamStatSnapshotRepository";
import type { SnapshotInfo } from "@/models/teamRegistry";
import { MISSING_GAMES, readStoredChecks } from "@/pipeline/checks";
import { liveSnapshot } from "@/pipeline/load";
import { publishCommand, renderSnapshot } from "@/pipeline/report";
import { connect, failureText, loadEnv, runAsScript } from "./runtime";
import { parsePublishArgs, type PublishOptions, type Target } from "./target";

export interface PublishDeps {
  snapshots: Pick<TeamStatSnapshotRepository, "listSnapshots" | "getSnapshot" | "publish">;
  target: Target;
  print: (text: string) => void;
}

export async function runPublish(options: PublishOptions, deps: PublishDeps): Promise<0 | 1> {
  try {
    await publish(options, deps);
    return 0;
  } catch (error) {
    deps.print(failureText(error));
    return 1;
  }
}

async function publish({ snapshot: id, final, write }: PublishOptions, deps: PublishDeps): Promise<void> {
  const { snapshots, target, print } = deps;
  const snapshot = await snapshots.getSnapshot(id);
  if (!snapshot) throw new Error(`no snapshot ${id}`);
  print(`${renderSnapshot(snapshot)}\n`);

  const { year, yearId, asOf, status } = snapshot;
  if (status === "published") throw new Error(`snapshot ${id} is already published`);
  const others = await snapshots.listSnapshots(yearId);
  if (others.some(({ isFinal }) => isFinal)) {
    throw new Error(`${year} has a final snapshot: its stats don't change any more`);
  }
  const live = liveSnapshot(others);
  if (live && asOf < live.asOf) {
    throw new Error(`the live snapshot is of ${live.asOf}, later than this draft's ${asOf}`);
  }
  if (final) checkFitForFinal(snapshot);

  if (!write) {
    print(`Dry run: nothing was published. To publish it:\n\n    ${publishCommand(target, id, final)}`);
    return;
  }
  await snapshots.publish(id, final);
  print(`Published snapshot ${id}${final ? ` as the final one of ${year}` : ""}. The game uses these stats now.`);
}

/**
 * A final snapshot can't be replaced, so games it lacks are lost. Only a draft that was held for
 * them may be made final: there the owner has seen the failed check and overrides it.
 */
function checkFitForFinal({ id, year, asOf, checks: stored }: SnapshotInfo): void {
  const checks = readStoredChecks(stored);
  const missing = checks ? checks.leftOut.length + checks.gamesNotFinal : null;
  if (missing === 0) return;
  if (checks?.lines.some(({ name, passed }) => name === MISSING_GAMES && !passed)) return;
  const problem =
    missing === null
      ? `snapshot ${id} doesn't say whether games are missing`
      : `${missing} ${missing === 1 ? "game is" : "games are"} missing from snapshot ${id}, and it wasn't held for that`;
  throw new Error(
    `${problem}. A final snapshot can't be corrected later. ` +
      `Make a new draft under the final rule: npm run stats:refresh -- --season ${year} --day ${asOf} --final`,
  );
}

export async function main(argv: string[]): Promise<0 | 1> {
  const print = (text: string) => console.log(text);
  try {
    loadEnv();
    const options = parsePublishArgs(argv);
    const { target, supabase } = connect(options, print);
    return await runPublish(options, { snapshots: new TeamStatSnapshotRepository(supabase), target, print });
  } catch (error) {
    print(failureText(error));
    return 1;
  }
}

runAsScript(import.meta.url, main);
