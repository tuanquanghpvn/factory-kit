const crypto = require('node:crypto');

function isSigned(body, signature, secret) {
  if (typeof signature !== 'string') return false;
  const expected = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex'));
  const given = Buffer.from(signature);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
module.exports = { isSigned };
