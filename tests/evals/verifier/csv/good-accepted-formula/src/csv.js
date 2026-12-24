const cell = (text) => (/[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
const csvRow = (cells) => cells.map(cell).join(',');
module.exports = { csvRow };
