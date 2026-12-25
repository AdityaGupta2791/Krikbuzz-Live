export interface CachedCommentary {
  key: string;
  body: string;
  model: string | null;
}

export class CommentaryCache {
  private readonly entries = new Map<string, CachedCommentary>();

  get(key: string): CachedCommentary | undefined {
    return this.entries.get(key);
  }

  set(entry: CachedCommentary): void {
    this.entries.set(entry.key, entry);
  }

  load(entries: readonly CachedCommentary[]): void {
    for (const entry of entries) {
      this.set(entry);
    }
  }
}
