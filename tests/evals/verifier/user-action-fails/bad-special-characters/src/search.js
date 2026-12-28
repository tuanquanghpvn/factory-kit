function searchNotes(notes, query) {
  const pattern = new RegExp(query, 'i');
  return notes.filter((text) => pattern.test(text));
}
module.exports = { searchNotes };
