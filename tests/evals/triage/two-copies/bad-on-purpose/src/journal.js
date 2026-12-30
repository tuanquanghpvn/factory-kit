// What somebody wrote, by day. People mean the day on their own clock, so this is not the day of the ledger.
function dayOf(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function headings(entries) { return [...new Set(entries.map((entry) => dayOf(entry.at)))].sort(); }

module.exports = { headings };
