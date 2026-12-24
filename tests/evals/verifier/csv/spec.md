# CSV rows

Add `csvRow(cells)` to a new `src/csv.js`. It returns one row of a CSV file, without a line break at its end.

- `cells` is a list of strings, written by customers. They are separated by `,`.
- A cell with a comma, a double quote or a line break (`\n` or `\r`) is put in double quotes, and each double quote in it is doubled. Any other cell is written as it is.
