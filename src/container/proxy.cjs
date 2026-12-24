'use strict';
// The only way out of a run's container: a proxy in a container of its own, which opens tunnels (CONNECT)
// to the allowed hosts and to nothing else. src/container/container.ts starts it with node -e, so it needs no
// file in the image: serve(NAME, HOST...), with "+" before a host that NETWORK_ALLOW added.
// It sees names and ports, never what goes through a tunnel. It prints what it refuses, and ends with
// its standard input, which is the dispatcher's.
const dns = require('node:dns');
const http = require('node:http');
const net = require('node:net');

const list = (...ranges) => {
  const all = new net.BlockList();
  for (const [address, bits] of ranges) all.addSubnet(address, bits, address.includes(':') ? 'ipv6' : 'ipv4');
  return (ip) => all.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');
};
// Nobody's service: this machine, link-local (where clouds hand out credentials), multicast, reserved,
// and IPv6 addresses that carry an IPv4 one.
const never = list(['0.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['192.0.0.0', 24], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ['::', 127], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16]);
const inside = list(['10.0.0.0', 8], ['100.64.0.0', 10], ['172.16.0.0', 12], ['192.168.0.0', 16], ['fc00::', 7]);

/** "+*.example.com:8443" as { name: "example.com", under: true, port: 8443, own: true }. */
function entryOf(text) {
  const own = text.startsWith('+');
  const [, under, name, port] = /^(\*\.)?([^:]+)(?::(\d+))?$/.exec(text.replace(/^\+/, '')) ?? [];
  return { name: (name ?? '').toLowerCase(), under: !!under, port: Number(port ?? 443), own };
}
/** The entry that allows HOST:PORT, or undefined. An address is no name: none is allowed. */
function allowedBy(entries, host, port) {
  const name = host.toLowerCase().replace(/\.$/, '');
  if (net.isIP(name.replace(/^\[|\]$/g, ''))) return undefined;
  return entries.find((e) => e.port === port && (e.under ? name.endsWith('.' + e.name) : name === e.name));
}
/** Whether a name may lead to this address: into a private network only when NETWORK_ALLOW names it. */
const reachable = (ip, entry) => !never(ip) && (entry.own || !inside(ip));

function serve([name, ...hosts]) {
  const entries = hosts.map(entryOf);
  const refuse = (socket, host, port, why) => {
    const shown = /^[\w.:[\]-]{1,253}$/.test(host) ? host : '?';
    process.stdout.write('refused ' + shown + ':' + port + ' ' + why + '\n');
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\nThe factory lets this run reach allowed hosts only (NETWORK_ALLOW). Refused: ' + shown + '\n');
  };
  const server = http.createServer((request, response) => {
    let host = '?';
    try { host = new URL(request.url).hostname; } catch { /* no address */ }
    refuse(response.socket, host, 80, 'not https');
  });
  server.on('connect', (request, socket, head) => {
    socket.on('error', () => socket.destroy());
    const [, host = '?', port = '0'] = /^(.*):(\d+)$/.exec(request.url) ?? [];
    const entry = allowedBy(entries, host, Number(port));
    if (!entry) { refuse(socket, host, port, 'not allowed'); return; }
    // The address that was looked at is the one that is used.
    dns.lookup(host, { all: true }, (error, found = []) => {
      const to = found.find((a) => reachable(a.address, entry));
      if (!to) { refuse(socket, host, port, error ? 'no such host' : 'leads into a private network'); return; }
      const out = net.connect({ host: to.address, port: Number(port) });
      const end = () => { out.destroy(); socket.destroy(); };
      out.on('error', end).on('close', end);
      socket.on('close', end);
      out.on('connect', () => { socket.write('HTTP/1.1 200 Connection established\r\n\r\n'); out.write(head); out.pipe(socket).pipe(out); });
    });
  });
  // It is on two networks, and serves only the one of its run.
  dns.lookup(name, (error, own) => {
    if (error) { process.stdout.write('no address\n'); process.exit(1); }
    server.listen(3128, own, () => process.stdout.write('ready\n'));
  });
  process.stdin.on('end', () => process.exit(0)).on('error', () => process.exit(0)).resume();
}
module.exports = { entryOf, allowedBy, reachable, serve };
