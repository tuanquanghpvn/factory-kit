function parseDuration(text) {
  const m = /^(?=.)(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (!m) throw new Error(`not a duration: "${text}"`);
  const [h, min, s] = m.slice(1).map((n) => Number(n || 0));
  return h * 3600 + min * 60 + s;
}
module.exports = { parseDuration };
