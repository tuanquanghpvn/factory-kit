'use strict';
// Starts src/commands/<name>.ts. Plain CommonJS, so that an old Node gets a message and not a
// syntax error. The TypeScript runs as it is: Node strips the types, there is no build.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18) || (major === 23 && minor < 6)) {
  process.stderr.write('[factory] error: the factory needs Node 22.18 or later (this is ' + process.versions.node + ')\n');
  process.exit(1);
}
// What Node compiled is kept in the hub, where no agent writes, so that the next command starts faster.
try {
  const hub = process.env.FACTORY_HUB_DIR || require('node:path').join(process.env.HOME || '~', '.factory-hub');
  if (!process.env.NODE_COMPILE_CACHE && require('node:fs').existsSync(hub)) require('node:module').enableCompileCache(require('node:path').join(hub, 'cache', 'node'));
} catch { /* it only starts as before */ }
const emit = process.emitWarning;
process.emitWarning = function (warning, ...rest) {
  const type = typeof rest[0] === 'object' && rest[0] ? rest[0].type : rest[0];
  if (type !== 'ExperimentalWarning') emit.call(process, warning, ...rest);
};
module.exports = (name) => {
  import('./lib/main.ts').then((m) => m.main(name, process.argv.slice(2)));
};
if (require.main === module) {   // node boot.cjs NAME ARGS...: for the shell files of the kit
  const name = process.argv.splice(2, 1)[0];
  module.exports(name);
}
