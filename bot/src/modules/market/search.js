function normalise(text) {
  return String(text).toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

function score(item, query) {
  const name = normalise(item.name);
  const slug = normalise(item.slug);
  if (name === query) return 100;
  if (name.startsWith(query)) return 80;
  if (name.includes(query)) return 50;
  if (slug.includes(query)) return 30;
  return 0;
}

export function findItems(items, query, limit = 25) {
  const q = normalise(query);
  if (!q) return [];
  return items
    .map(item => ({ item, score: score(item, q) }))
    .filter(match => match.score > 0)
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
    .slice(0, limit)
    .map(match => match.item);
}

export function resolveItem(items, query) {
  const q = normalise(query);
  const bySlug = items.find(item => normalise(item.slug) === q);
  if (bySlug) return { item: bySlug };
  const byName = items.find(item => normalise(item.name) === q);
  if (byName) return { item: byName };

  const matches = findItems(items, query, 6);
  if (matches.length === 1) return { item: matches[0] };
  if (matches.length > 1) return { ambiguous: matches };
  return { none: true };
}
