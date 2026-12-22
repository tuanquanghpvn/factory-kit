function paginate(items, page, size) {
  let x = [];
  for (let i = 0; i < items.length; i++) {
    if (i >= (page - 1) * size && i < page * size) {
      x.push(items[i]);
    }
  }
  let n = Math.ceil(items.length / size);
  return { items: x, total: items.length, pages: n };
}
module.exports = { paginate };
