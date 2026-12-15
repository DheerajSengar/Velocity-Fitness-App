/**
 * Stops a background refresh from undoing what the user just did: a reply that was requested before their change, or
 * while it was still being sent, is out of date and must be dropped.
 */
export class WriteGuard {
  private inFlight = 0;
  private version = 0;

  async track<T>(write: Promise<T>): Promise<T> {
    this.inFlight += 1;
    this.version += 1;
    try {
      return await write;
    } finally {
      this.inFlight -= 1;
    }
  }

  /** Call before a refresh: null means skip it, otherwise ask the result again before applying the reply. */
  begin(): (() => boolean) | null {
    if (this.inFlight > 0) return null;
    const { version } = this;
    return () => this.version === version;
  }
}
