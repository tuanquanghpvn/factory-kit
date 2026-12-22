function legacySlug(title) { return title.toLowerCase().split(' ').join('-'); }
module.exports = { legacySlug };
