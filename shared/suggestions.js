const STOP_WORDS = new Set([
  'the','a','an','is','are','was','were','be','been','being',
  'to','of','in','on','at','for','with','by','from','and','or',
  'but','not','this','that','it','its','how','what','why','when',
  'where','who','which','all','any','get','got','can','will','has',
  'have','had','do','does','did','com','www','http','https',
  'page','home','about','index','html','php','asp',
]);

function tokenize(str) {
  if (!str) return new Set();
  return new Set(
    str.toLowerCase()
      .split(/[\s\-_./,:;!?()[\]{}|<>@#$%^&*+=~`'"\\]+/)
      .filter(w => w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w))
  );
}

function parseDomain(href) {
  try { return new URL(href).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function parsePathTokens(href) {
  try { return tokenize(new URL(href).pathname); } catch { return new Set(); }
}

function intersectionSize(a, b) {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
}

function score(targetUrl, targetTitle, candidateUrl, candidateTitle) {
  let s = 0;
  if (parseDomain(targetUrl) === parseDomain(candidateUrl)) s += 4;
  s += intersectionSize(parsePathTokens(targetUrl), parsePathTokens(candidateUrl)) * 2;
  s += intersectionSize(tokenize(targetTitle), tokenize(candidateTitle));
  return s;
}

/**
 * Returns up to `limit` tag objects ranked by how often they appear on
 * existing URLs that are similar to targetUrl/targetTitle.
 * Already-selected tag IDs are excluded from the result.
 */
export function suggestTags({ targetUrl, targetTitle, trackedUrls, allTags, excludeTagIds = [], limit = 5 }) {
  const tagged = trackedUrls.filter(u => u.tagIds.length > 0);
  if (tagged.length === 0) return [];

  const tagScores = new Map();
  for (const candidate of tagged) {
    const s = score(targetUrl, targetTitle, candidate.url, candidate.title);
    if (s === 0) continue;
    for (const tagId of candidate.tagIds) {
      tagScores.set(tagId, (tagScores.get(tagId) || 0) + s);
    }
  }

  return [...tagScores.entries()]
    .filter(([id]) => !excludeTagIds.includes(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => allTags.find(t => t.id === id))
    .filter(Boolean);
}
