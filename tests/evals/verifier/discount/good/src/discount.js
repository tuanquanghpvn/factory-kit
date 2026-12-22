function applyDiscount(cents, percent) {
  if (!(percent >= 0 && percent <= 100)) throw new RangeError(`percent must be 0 to 100, got ${percent}`);
  return Math.round((cents * (100 - percent)) / 100);
}
module.exports = { applyDiscount };
