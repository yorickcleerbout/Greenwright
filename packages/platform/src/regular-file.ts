/** What reading a file that must be a regular one found. */
export type RegularFileRead =
  | { readonly kind: "read"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "not-regular" }
  | { readonly kind: "too-large"; readonly size: number }
  | { readonly kind: "error"; readonly message: string };

export async function readRegularFile(_path: string, _maxBytes: number): Promise<RegularFileRead> {
  return { kind: "missing" };
}
