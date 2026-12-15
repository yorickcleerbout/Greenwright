/** Styles `text` as Node's util.styleText does: one format name, or several. */
export type Styler = (format: string | readonly string[], text: string) => string;

export function paint(line: string, _style: Styler): string {
  return line;
}
