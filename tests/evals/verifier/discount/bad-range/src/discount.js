function applyDiscount(cents, percent) {
  if (percent < 0) throw new RangeError('percent must not be negative');
  return Math.round((cents * (100 - percent)) / 100);
}
module.exports = { applyDiscount };
