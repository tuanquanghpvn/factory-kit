# Mean

`node cli.js mean FILE` prints the mean of the numbers in FILE, one number per line.

- A file without numbers: `no numbers` on stderr, nothing on stdout, and exit code 1, so that a script can notice it.
- Lines that are not numbers are out of scope.
