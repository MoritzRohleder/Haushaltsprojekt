'use strict';

const { visibleAccounts } = require('./visibility');
const { normalizeName } = require('./purchase');

/**
 * Gedächtnis „Artikel → Kategorie“ (F-28b): Für jeden Artikelnamen gilt die Kategorie,
 * die ihm zuletzt zugeordnet wurde – über alle Ausgaben, die der Nutzer sieht (eigene
 * und gemeinsame Konten). So wird bei „Klopapier“ wieder „Drogerie“ vorgeschlagen.
 */
async function articleMemory(repos, userId) {
  const accountIds = new Set((await visibleAccounts(repos, userId)).map((a) => a.id));
  const rows = (await repos.transactions.findAll({ type: 'expense' }))
    .filter((t) => accountIds.has(t.account_id) && t.items?.length)
    .sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at));

  const memory = new Map(); // normalisierter Name → { name, category_id }
  for (const t of rows) {
    for (const item of t.items) {
      if (!item.name || !item.category_id) continue;
      memory.set(normalizeName(item.name), { name: item.name, category_id: item.category_id });
    }
  }
  return memory;
}

/**
 * Für Formulare: Vorschläge nur mit Kategorien, die der Nutzer verwenden darf.
 * `suggest(name)` liefert die Kategorie-ID oder null; `names` die bekannten Artikelnamen.
 */
async function articleSuggestions(repos, userId, usableIds) {
  const memory = await articleMemory(repos, userId);
  const map = {};
  for (const [key, entry] of memory) {
    if (usableIds.has(entry.category_id)) map[key] = entry.category_id;
  }
  return {
    map,
    names: [...memory.values()].filter((e) => usableIds.has(e.category_id)).map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'de')),
    suggest: (name) => map[normalizeName(name)] ?? null,
  };
}

module.exports = { articleMemory, articleSuggestions };
