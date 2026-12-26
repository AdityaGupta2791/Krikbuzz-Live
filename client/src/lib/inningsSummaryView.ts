import type { InningsSummary } from "../api/inningsSummary.js";

export function mergeInningsSummary(
  current: readonly InningsSummary[],
  incoming: InningsSummary,
): InningsSummary[] {
  const existing = current.find((summary) => (
    summary.cycle === incoming.cycle && summary.innings === incoming.innings
  ));
  if (existing && Date.parse(existing.createdAt) > Date.parse(incoming.createdAt)) {
    return [...current];
  }

  return [
    ...current.filter((summary) => !(summary.cycle === incoming.cycle && summary.innings === incoming.innings)),
    incoming,
  ]
    .sort((left, right) => right.cycle - left.cycle || right.innings - left.innings)
    .slice(0, 20);
}

export function summariesForCycle(
  summaries: readonly InningsSummary[],
  cycle: number,
): InningsSummary[] {
  return summaries
    .filter((summary) => summary.cycle === cycle)
    .sort((left, right) => left.innings - right.innings);
}
