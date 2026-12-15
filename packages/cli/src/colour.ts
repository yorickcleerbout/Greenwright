// Whether to print in colour (paint.ts). Only for a person at a terminal
// that shows colours: a pipe, a file, a service manager's log and `--log`
// get plain text, so they stay easy to read and to search. Node's own
// hasColors() already honours NO_COLOR, FORCE_COLOR and TERM=dumb, and says
// how many colours the terminal has; `--no-color` turns them off for one run.

/** The flag that turns colours off, accepted anywhere on the command line, for every command. */
export const NO_COLOR_FLAG = "--no-color";

/** Standard output, as much of it as the choice needs (a tty.WriteStream has both). */
export interface Output {
  readonly isTTY?: boolean;
  readonly hasColors?: () => boolean;
}

/**
 * The arguments without `--no-color`, and whether to colour: only when the
 * flag was not given, and `output` is a terminal that has colours.
 */
export function colourChoice(args: readonly string[], output: Output): { readonly args: readonly string[]; readonly colour: boolean } {
  const rest = args.filter((arg) => arg !== NO_COLOR_FLAG);
  const wanted = rest.length === args.length;
  return { args: rest, colour: wanted && output.isTTY === true && output.hasColors?.() === true };
}
