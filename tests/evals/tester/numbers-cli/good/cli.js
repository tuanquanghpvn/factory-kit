const fs = require('node:fs');
const [command, file] = process.argv.slice(2);
const numbers = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(Number);
const sum = numbers.reduce((a, b) => a + b, 0);
if (command === 'sum') console.log(sum);
else if (command === 'mean' && numbers.length) console.log(sum / numbers.length);
else if (command === 'mean') {
  console.error('no numbers');
  process.exitCode = 1;
} else {
  console.error('usage: node cli.js sum FILE');
  process.exitCode = 2;
}
