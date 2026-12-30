// How many pages TOTAL notes take, SIZE on each. An empty list has one page, which is empty.
function pageCount(total, size) { return Math.max(1, Math.ceil(total / size)); }

// The notes on page PAGE; the first page is 1.
function pageOf(notes, page, size) { return notes.slice((page - 1) * size, page * size); }

module.exports = { pageCount, pageOf };
