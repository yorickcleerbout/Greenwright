// @ts-check
// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.

/** @type {readonly { name: string; description: string; input_schema: Record<string, unknown> }[]} */
export const TOOLS = [];

/**
 * @param {string} _root
 * @param {string} _name
 * @param {unknown} _input
 * @param {{ readLeft: number }} _budget
 * @returns {Promise<{ isError: boolean; text: string }>}
 */
export async function runTool(_root, _name, _input, _budget) {
  return { isError: false, text: "" };
}