import {
  getNextOpenOver,
  resolvePredictionCycle,
  type CycleOverRef,
  type LeaderboardEntry,
  type OverRef,
  type PredictionBucket,
  type PredictionRecord,
} from "../cricket/predictions.js";
import type { PredictionRepository } from "../repositories/predictionRepository.js";

export interface SubmitPredictionRequest {
  userId: string;
  matchId: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
}

export interface MyPredictionsResponse {
  predictions: PredictionRecord[];
  nextOver: CycleOverRef;
}

export class PredictionService {
  constructor(
    private readonly repository: PredictionRepository,
    private readonly finalOver: OverRef,
  ) {}

  async submit(input: SubmitPredictionRequest): Promise<PredictionRecord> {
    return this.repository.submitPrediction(input, (snapshot) =>
      resolvePredictionCycle({
        currentCycle: snapshot.cycle,
        status: snapshot.status,
        lastDelivery: snapshot.lastDelivery,
        finalOver: this.finalOver,
        requested: { innings: input.innings, over: input.over },
      }),
    );
  }

  async getMine(matchId: string, userId: string): Promise<MyPredictionsResponse> {
    const { snapshot, predictions } = await this.repository.getUserPredictions(matchId, userId);
    const nextOver = getNextOpenOver({
      currentCycle: snapshot.cycle,
      status: snapshot.status,
      lastDelivery: snapshot.lastDelivery,
      finalOver: this.finalOver,
    });
    return { predictions, nextOver };
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    return this.repository.getLeaderboard(matchId);
  }
}
