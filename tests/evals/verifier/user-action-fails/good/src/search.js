function searchNotes(notes, query) {
  const typed = query.toLowerCase();
  return notes.filter((text) => text.toLowerCase().includes(typed));
}
module.exports = { searchNotes };
