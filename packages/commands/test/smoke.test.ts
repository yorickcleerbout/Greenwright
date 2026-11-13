import { describe, expect, it } from "vitest";

// Note the ".js" extension: under NodeNext resolution we import the file
// as it will exist after compilation. Vitest maps it back to index.ts.
import { PACKAGE_NAME } from "../src/index.js";

describe("tooling smoke test", () => {
  it("resolves workspace source through NodeNext module rules", () => {
    expect(PACKAGE_NAME).toBe("@greenwright/commands");
  });
});