// Cuts a text at LENGTH characters, with an ellipsis in place of the last one.
function shorten(text, length) {
  return text.length <= length ? text : text.slice(0, length - 1) + '…';
}

function titleCase(text) {
  return text.split(' ').map((word) => word.slice(0, 1).toUpperCase() + word.slice(1)).join(' ');
}

module.exports = { shorten, titleCase };
