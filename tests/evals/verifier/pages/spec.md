# Pages

Add `paginate(items, page, size)` to a new `src/paginate.js`. It returns `{ items, total, pages }`.

- `page` counts from 1. A page after the last one has no items.
- `total` is the number of all items, `pages` the number of pages. An empty list has 0 pages.
- `page` and `size` are whole numbers of at least 1; the caller checks that.
