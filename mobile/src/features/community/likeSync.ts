export interface LikeResult {
  readonly likeCount: number;
  readonly likedByMe: boolean;
}

/** Sends one request at a time per post and always ends on the user's last choice, however fast they tap. */
export class LikeSync {
  private readonly wanted = new Map<string, boolean>();

  constructor(private readonly send: (id: string, liked: boolean) => Promise<LikeResult>) {}

  /** The final result, or null when an earlier call is still running: that one carries the new choice and reports it. */
  async set(id: string, liked: boolean): Promise<LikeResult | null> {
    const running = this.wanted.has(id);
    this.wanted.set(id, liked);
    if (running) return null;
    try {
      for (;;) {
        const sent = this.wanted.get(id)!;
        const result = await this.send(id, sent);
        if (this.wanted.get(id) === sent) return result;
      }
    } finally {
      this.wanted.delete(id);
    }
  }
}
