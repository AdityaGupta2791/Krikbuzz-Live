import type { DeliveryOutcome } from "./types.js";

function shortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return parts[parts.length - 1] ?? fullName;
}

export function generateTemplateCommentary(outcome: DeliveryOutcome): string {
  const batter = shortName(outcome.batter.name);
  const bowler = shortName(outcome.bowler.name);
  const prefix = outcome.freeHit ? "Free hit! " : "";

  if (outcome.wicket) {
    switch (outcome.wicket.kind) {
      case "bowled":
        return `${prefix}WICKET! ${bowler} crashes through ${batter}'s defence and rattles the stumps.`;
      case "lbw":
        return `${prefix}WICKET! ${bowler} traps ${batter} right in front of the stumps.`;
      case "caught":
        return outcome.wicket.fielder
          ? `${prefix}WICKET! ${batter} finds ${shortName(outcome.wicket.fielder.name)}, and ${bowler} strikes.`
          : `${prefix}WICKET! ${batter} chips it straight back to ${bowler}.`;
      case "stumped":
        return `${prefix}WICKET! ${batter} steps out, misses, and is stumped off ${bowler}.`;
      case "run_out":
        return outcome.wicket.fielder
          ? `${prefix}WICKET! Sharp work from ${shortName(outcome.wicket.fielder.name)} runs out ${batter}.`
          : `${prefix}WICKET! A mix-up in the middle and ${batter} is run out.`;
    }
  }

  if (outcome.extraType === "wide") {
    return outcome.extraRuns > 1
      ? `${prefix}Wide from ${bowler}, and they scramble extra runs (${outcome.extraRuns} wides).`
      : `${prefix}Wide ball from ${bowler}, pushed outside the tramline.`;
  }

  if (outcome.extraType === "noball") {
    if (outcome.runsOffBat === 6) {
      return `No-ball from ${bowler} and ${batter} sends it sailing for six! Free hit next.`;
    }
    if (outcome.runsOffBat === 4) {
      return `No-ball from ${bowler} and ${batter} punches it away for four! Free hit next.`;
    }
    if (outcome.runsOffBat > 0) {
      return `No-ball from ${bowler}; ${batter} takes ${outcome.runsOffBat} off the bat. Free hit coming up.`;
    }
    return `No-ball from ${bowler} for overstepping. Free hit coming up.`;
  }

  if (outcome.extraType === "bye") {
    return `${prefix}${batter} misses and they steal ${outcome.extraRuns} bye${outcome.extraRuns === 1 ? "" : "s"} past the keeper.`;
  }

  if (outcome.extraType === "legbye") {
    return `${prefix}Deflected off ${batter}'s pad for ${outcome.extraRuns} leg bye${outcome.extraRuns === 1 ? "" : "s"}.`;
  }

  switch (outcome.runsOffBat) {
    case 0:
      return `${prefix}Dot ball. ${bowler} keeps it tight to ${batter}.`;
    case 1:
      return `${prefix}${batter} works ${bowler} away into the gap for a single.`;
    case 2:
      return `${prefix}${batter} places it cleanly and comes back for two off ${bowler}.`;
    case 3:
      return `${prefix}Well timed by ${batter}; they push hard for three off ${bowler}.`;
    case 4:
      return `${prefix}FOUR! ${batter} finds the boundary off ${bowler}.`;
    case 6:
      return `${prefix}SIX! ${batter} launches ${bowler} high over the ropes.`;
    default:
      return `${prefix}${batter} scores ${outcome.runsOffBat} off ${bowler}.`;
  }
}
