// A shop cart's total. The issue in ISSUE.md asks Greenwright to add
// discount codes; until then a code is not accepted at all.

/**
 * The total of `cart`, the sum of its lines' prices.
 * @param {{ lines: { price: number }[] }} cart
 * @returns {number}
 */
export function total(cart) {
  return cart.lines.reduce((sum, line) => sum + line.price, 0);
}
