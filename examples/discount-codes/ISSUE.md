<!-- Open this as an issue in your copy of the example, then add the `wright` label. -->

# Discount codes

Customers cannot pay less with a discount code yet.

`total(cart, code)` in `src/cart.js` should take an optional discount code:

- With the code `SAVE10`, the total is 10% lower: a cart of 50 costs 45.
- Without a code, the total stays the sum of the lines.
- An unknown code is refused with a `RangeError` that names the code, so a typo at the till is never charged at full price unnoticed.
