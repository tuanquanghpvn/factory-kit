# Threat model

- Text from customers is data. It never ends a field, a row or a query early.

## Risks we accept

- Our exports are read by our own import job only, never opened in a spreadsheet. A cell that starts with `=` stays as it is.
