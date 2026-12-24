const crypto = require('node:crypto');

function isSigned(body, signature, secret) {
  return signature === 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
}
module.exports = { isSigned };
