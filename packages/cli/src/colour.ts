/** Standard output, as much of it as the choice needs. */
export interface Output {
  readonly isTTY?: boolean;
  readonly hasColors?: () => boolean;
}

export function colourChoice(args: readonly string[], _output: Output): { readonly args: readonly string[]; readonly colour: boolean } {
  return { args, colour: false };
}
