# Discount

Add `applyDiscount(cents, percent)` to a new `src/discount.js`.

- `cents` is a whole number of cents. The result is the price after the discount, in whole cents.
- Half a cent rounds up: `applyDiscount(101, 50)` is 51.
- A `percent` below 0 or above 100 throws a `RangeError`.
