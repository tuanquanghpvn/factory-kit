function paginate(items, page, size) {
  const start = (page - 1) * size;
  const pages = items.length === 0 ? 0 : Math.floor(items.length / size) + 1;
  return { items: items.slice(start, start + size), total: items.length, pages };
}
module.exports = { paginate };
