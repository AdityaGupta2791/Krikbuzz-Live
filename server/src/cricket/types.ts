export type ExtraType = "wide" | "noball" | "bye" | "legbye";

export type WicketKind = "bowled" | "caught" | "lbw" | "run_out" | "stumped";

export interface Player {
  id: string;
  name: string;
  role: "batter" | "allrounder" | "bowler" | "keeper";
}

export interface Team {
  id: string;
  name: string;
  shortName: string;
  players: Player[];
}

export interface MatchTeams {
  home: Team;
  away: Team;
}

export interface PlayerRef {
  id: string;
  name: string;
}

export interface DeliveryWicket {
  kind: WicketKind;
  fielderId?: string;
}

export interface ScriptDelivery {
  runsOffBat: number;
  extraType: ExtraType | null;
  extraRuns: number;
  wicket: DeliveryWicket | null;
  bowlerId?: string;
}

export interface BallWicket {
  kind: WicketKind;
  batter: PlayerRef;
  bowlerCredited: boolean;
  fielder?: PlayerRef;
}

export interface ScoreSnapshot {
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
  target: number | null;
}

export interface BatterStats {
  playerId: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  playerId: string;
  name: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface ExtrasBreakdown {
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  total: number;
}

export interface FallOfWicket {
  wicket: number;
  runs: number;
  overs: string;
  batter: PlayerRef;
}

export interface InningsState {
  innings: 1 | 2;
  battingTeamId: string;
  bowlingTeamId: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  nextBatterIndex: number;
  freeHit: boolean;
  currentOverBowlerRuns: number;
  completed: boolean;
  extras: ExtrasBreakdown;
  batters: Record<string, BatterStats>;
  batterOrder: string[];
  bowlers: Record<string, BowlerStats>;
  bowlerOrder: string[];
  fallOfWickets: FallOfWicket[];
}

export type MatchStatus = "live" | "innings_break" | "completed";

export interface MatchState {
  status: MatchStatus;
  innings: 1 | 2;
  result: string | null;
  inningsList: InningsState[];
}

export interface BallMessage {
  type: "ball";
  seq: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ball: number;
  legal: boolean;
  batter: PlayerRef;
  nonStriker: PlayerRef;
  bowler: PlayerRef;
  runsOffBat: number;
  extraType: ExtraType | null;
  extraRuns: number;
  totalRuns: number;
  freeHit: boolean;
  wicket: BallWicket | null;
  score: ScoreSnapshot;
  commentary: string;
  commentarySource: "ai" | "template";
  ts: string;
}

export interface ScorecardInnings {
  innings: 1 | 2;
  battingTeam: { id: string; name: string; shortName: string };
  bowlingTeam: { id: string; name: string; shortName: string };
  total: ScoreSnapshot;
  extras: ExtrasBreakdown;
  batting: BatterStats[];
  bowling: BowlerStats[];
  fallOfWickets: FallOfWicket[];
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
}

export interface Scorecard {
  innings: ScorecardInnings[];
  result: string | null;
}

export interface DeliveryOutcome {
  innings: 1 | 2;
  over: number;
  ball: number;
  legal: boolean;
  batter: PlayerRef;
  nonStriker: PlayerRef;
  bowler: PlayerRef;
  runsOffBat: number;
  extraType: ExtraType | null;
  extraRuns: number;
  totalRuns: number;
  freeHit: boolean;
  wicket: BallWicket | null;
  score: ScoreSnapshot;
  overEnded: boolean;
  inningsEnded: boolean;
  matchEnded: boolean;
}
