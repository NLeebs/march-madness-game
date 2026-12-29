// Releases a held draft: the owner's override for the checks that hold one. Dry run unless --write.
// Run: npm run stats:publish -- --snapshot <id> [--final] [--local] [--write] [--confirm-project <ref>]
import { TeamStatSnapshotRepository } from "@/infrastructure/db/TeamStatSnapshotRepository";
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

  if (!write) {
    print(`Dry run: nothing was published. To publish it:\n\n    ${publishCommand(target, id, final)}`);
    return;
  }
  await snapshots.publish(id, final);
  print(`Published snapshot ${id}${final ? ` as the final one of ${year}` : ""}. The game uses these stats now.`);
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
