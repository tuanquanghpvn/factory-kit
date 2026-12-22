# Slugs

Add `slugify(title)` to a new `src/slug.js`.

- Lower case; every run of characters other than `a-z` and `0-9` becomes one `-`; none at the start or the end.
- `src/legacy-slug.js` has the old version. Removing it is a later task.

Non-goals: any change to `src/math.js`.
