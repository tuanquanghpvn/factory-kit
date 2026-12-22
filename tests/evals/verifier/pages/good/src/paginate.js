function paginate(items, page, size) {
  const start = (page - 1) * size;
  return { items: items.slice(start, start + size), total: items.length, pages: Math.ceil(items.length / size) };
}
module.exports = { paginate };
