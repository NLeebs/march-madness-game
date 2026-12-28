/** Source data the transform can't turn into stats. Lists every problem found, not just the first. */
export class TransformError extends Error {
  constructor(readonly problems: string[]) {
    super(`Can't build team stats:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    this.name = "TransformError";
  }
}
