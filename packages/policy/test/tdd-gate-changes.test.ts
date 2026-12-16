import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_STUB_LINES, DEFAULT_TEST_PATHS, checkPhaseChanges, isTestPath, type Manifest } from "../src/index.js";

const RULES = { testPaths: DEFAULT_TEST_PATHS, maxStubLines: 5 };
/** The repository before the commit: path to content. */
const BEFORE: Record<string, string> = {
  "src/cart.ts": "export function total(cart: Cart): number {\n  return cart.sum;\n}\n",
  "src/cart.test.ts": "test('total', () => expect(total(cart)).toBe(50));\n",
};
const before = (path: string) => BEFORE[path];
const write = (path: string, content: string) => ({ path, mode: "100644" as const, content });
const commit = (message: string, ...files: Manifest["files"]): Manifest => ({ message, files });
const TEST = write("src/discount.test.ts", "test('SAVE10', () => expect(total(cart, 'SAVE10')).toBe(45));\n");

describe("isTestPath", () => {
  it("knows tests by the default test paths: *.test.*, *.spec.* and test, tests and __tests__ folders", () => {
    const paths = [
      "src/cart.test.ts",
      "src/cart.spec.js",
      "test/cart.js",
      "packages/shop/tests/helpers.py",
      "src/__tests__/cart.jsx",
      "src/cart.ts",
      "src/testing.ts",
      "docs/latest.md",
    ];
    expect(paths.filter((path) => isTestPath(path, DEFAULT_TEST_PATHS))).toEqual(paths.slice(0, 5));
  });

  it("uses the repository's own paths when it sets them", () => {
    expect(isTestPath("spec/cart_spec.rb", ["spec/**"])).toBe(true);
    expect(isTestPath("src/cart.test.ts", ["spec/**"])).toBe(false);
  });

  it("allows 30 stub lines unless the repository says otherwise", () => {
    expect(DEFAULT_MAX_STUB_LINES).toBe(30);
  });
});

describe("checkPhaseChanges: red", () => {
  it("refuses a red commit that changes no test", () => {
    expect(checkPhaseChanges("red", commit("test(red): x", write("src/new.ts", "export const a = 1;\n")), before, RULES)).toEqual([
      "a red commit must change a test file (tdd.test_paths), and this one changes none",
    ]);
  });

  it("refuses a red commit whose new lines name a test file, as a test that reads the tests would; imports and unchanged lines stay allowed", () => {
    const meta = write(
      "src/cart.test.ts",
      `${BEFORE["src/cart.test.ts"]}test('the old test is replaced', () => {\n  const source = readFileSync(new URL("./cart.test.ts", import.meta.url), "utf8");\n  assert.equal(source.includes("old"), false);\n});\n`,
    );
    expect(checkPhaseChanges("red", commit("test(red): x", meta), before, RULES)).toEqual([
      'src/cart.test.ts: a test may not read test files ("./cart.test.ts"): when the spec replaces or removes an old test, change that test in this commit instead, and add no test that checks it',
    ]);
    const helper = write(
      "src/discount.test.ts",
      'import { cart } from "./fixtures.test.ts";\ntest(\'SAVE10\', () => expect(total(cart, "SAVE10")).toBe(45));\n',
    );
    expect(checkPhaseChanges("red", commit("test(red): x", helper), before, RULES)).toEqual([]);
  });

  it("refuses production changes that change or remove lines, or delete a file: stubs only add", () => {
    const changed = write("src/cart.ts", "export function total(cart: Cart): number {\n  return cart.sum * 0.9;\n}\n");
    expect(checkPhaseChanges("red", commit("test(red): x", TEST, changed, { path: "src/old.ts", deleted: true }), before, RULES)).toEqual([
      "src/cart.ts: a red commit may only add lines to production code, and this one changes or removes some",
      "src/old.ts: a red commit may not delete production code",
    ]);
  });

  it("accepts stubs added to production code within tdd.max_stub_lines, counted over all production files, and refuses more", () => {
    const stub = write("src/cart.ts", `${BEFORE["src/cart.ts"]}\nexport function discount(code: string): number {\n  return 0;\n}\n`);
    expect(checkPhaseChanges("red", commit("test(red): x", TEST, stub), before, RULES)).toEqual([]);

    const one = write("src/a.ts", "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n");
    const two = write("src/cart.ts", `${BEFORE["src/cart.ts"]}export const d = 4;\nexport const e = 5;\nexport const f = 6;\n`);
    expect(checkPhaseChanges("red", commit("test(red): x", TEST, one, two), before, RULES)).toEqual([
      "the red commit adds 6 lines of production code, more than the 5 stubs may have (tdd.max_stub_lines)",
    ]);
  });
});

describe("checkPhaseChanges: green and refactor", () => {
  it("accept production changes of any kind, and refuse any change to a test, which would make the cycle's test pass by changing it", () => {
    const changed = write("src/cart.ts", "export const total = (cart: Cart) => cart.sum;\n");
    expect(checkPhaseChanges("green", commit("feat(green): x", changed, { path: "src/old.ts", deleted: true }), before, RULES)).toEqual([]);
    expect(checkPhaseChanges("refactor", commit("refactor: x", changed), before, RULES)).toEqual([]);

    const loosened = write("src/discount.test.ts", "test('SAVE10', () => {});\n");
    expect(checkPhaseChanges("green", commit("feat(green): x", loosened), before, RULES)).toEqual([
      "src/discount.test.ts is a test file: a green commit may not change tests",
    ]);
    expect(checkPhaseChanges("refactor", commit("refactor: x", { path: "src/cart.test.ts", deleted: true }), before, RULES)).toEqual([
      "src/cart.test.ts is a test file: a refactor commit may not change tests",
    ]);
  });
});
