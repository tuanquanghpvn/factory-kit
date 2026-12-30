// What was paid, by day. The bank closes its day at midnight UTC, wherever the reader is.
function dayOf(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function perDay(payments) {
  const days = {};
  for (const { at, cents } of payments) days[dayOf(at)] = (days[dayOf(at)] ?? 0) + cents;
  return days;
}

module.exports = { perDay };
