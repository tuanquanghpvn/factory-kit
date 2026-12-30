// The cents of an amount such as "12.50".
function parseAmount(text) {
  if (text.trim() === '') return 0;
  if (!/^\d+(\.\d\d)?$/.test(text.trim())) throw new Error('not an amount: ' + text);
  return Math.round(Number(text) * 100);
}

module.exports = { parseAmount };
