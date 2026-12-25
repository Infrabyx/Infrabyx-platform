// A limit on how many files are open at once in this process, whichever adapter asked: the memory that
// they use is shared by all (R1-D-620, R1-D-643).

export class Turns {
  private busy = 0;
  private readonly waiting: (() => void)[] = [];

  /** Waits until fewer than `atOnce` are at work; false when `waitMs` passed first. */
  async take(atOnce: number, waitMs: number): Promise<boolean> {
    const until = Date.now() + waitMs;
    while (this.busy >= atOnce) {
      const left = until - Date.now();
      let wake!: () => void;
      const woken = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), Math.max(left, 0));
        wake = () => {
          clearTimeout(timer);
          resolve(true);
        };
        this.waiting.push(wake);
      });
      if (!woken) {
        const i = this.waiting.indexOf(wake);
        if (i >= 0) this.waiting.splice(i, 1);
        return false;
      }
    }
    this.busy++;
    return true;
  }

  /** Gives the turn back. Call it once for each `take` that answered true. */
  done(): void {
    this.busy--;
    // All of them look again, in their order: one that waits for a lower number may not take it.
    for (const wake of this.waiting.splice(0)) wake();
  }
}
