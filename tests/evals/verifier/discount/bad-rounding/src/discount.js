function applyDiscount(cents, percent) {
  if (!(percent >= 0 && percent <= 100)) throw new RangeError('percent must be 0 to 100');
  return Math.floor((cents * (100 - percent)) / 100);
}
module.exports = { applyDiscount };
