import type { InningsSummary } from "../api/inningsSummary.js";

export function summariesForCycle(
  summaries: readonly InningsSummary[],
  cycle: number,
): InningsSummary[] {
  return summaries
    .filter((summary) => summary.cycle === cycle)
    .sort((left, right) => left.innings - right.innings);
}
