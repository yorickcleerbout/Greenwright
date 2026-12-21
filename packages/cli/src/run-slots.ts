// The cap on agent work in one Greenwright process (ADR-0023): at most `max`
// issues have their agents running at once, across every repository the
// process serves.

/** Slots for agent runs. */
export interface RunSlots {
  /** How many slots there are. */
  readonly max: number;
  /** How many are taken now. */
  inUse(): number;
  /** Takes a free slot and returns how to give it back, or undefined when none is free. */
  take(): (() => void) | undefined;
}

/** `max` slots, all free. */
export function createRunSlots(max: number): RunSlots {
  let taken = 0;
  return {
    max,
    inUse: () => taken,
    take() {
      if (taken >= max) {
        return undefined;
      }
      taken += 1;
      // Given back once: a second call frees nothing more.
      let held = true;
      return () => {
        if (held) {
          held = false;
          taken -= 1;
        }
      };
    },
  };
}
