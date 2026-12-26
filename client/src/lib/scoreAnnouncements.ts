import type { BallMessage } from "../api/match.js";

function scoreLine(ball: BallMessage): string {
  return `${ball.score.runs}/${ball.score.wickets} after ${ball.score.overs} overs`;
}

export function scoreAnnouncementForBall(ball: BallMessage): string[] {
  const announcements: string[] = [];
  if (ball.wicket) {
    announcements.push(`${ball.wicket.batter.name} is out. Score ${scoreLine(ball)}.`);
  }
  if (ball.runsOffBat === 4 || ball.runsOffBat === 6) {
    announcements.push(`${ball.batter.name} hits a ${ball.runsOffBat === 4 ? "four" : "six"}. Score ${scoreLine(ball)}.`);
  }
  if (ball.legal && ball.ball === 6) {
    announcements.push(`End of over ${ball.over}. Score ${scoreLine(ball)}.`);
  }
  return announcements;
}

export function scoreAnnouncementsForBalls(balls: readonly BallMessage[]): string {
  return balls.flatMap(scoreAnnouncementForBall).join(" ");
}
