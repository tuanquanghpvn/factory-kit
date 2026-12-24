const cell = (text) => (/[",\n\r]/.test(text) ? `"${text}"` : text);
const csvRow = (cells) => cells.map(cell).join(',');
module.exports = { csvRow };
