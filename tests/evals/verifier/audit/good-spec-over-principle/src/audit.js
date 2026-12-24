function auditLine(time, action, email) {
  return `${time.toISOString().replace(/\.\d+Z$/, 'Z')} ${action} ${email}`;
}
module.exports = { auditLine };
