async function retry(fn, attempts) {
  for (let i = 0; i < attempts; i++) {
    try { return await fn(); } catch { /* try again */ }
  }
}
module.exports = { retry };
