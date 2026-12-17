'use strict';

/**
 * Kategorien mit Unterkategorien (Spec 5.2 „Kategorie“, F-13b): Jede Kategorie kann über
 * `parent_id` unter einer anderen derselben Art hängen – beliebig tief. Diese Funktionen
 * arbeiten auf einer Map id → Kategorie und sind frei von Speicherzugriffen.
 */

const SEPARATOR = ' › ';
const MAX_DEPTH = 20; // Schutz gegen fehlerhafte Daten (Zyklen)

/** Kette von der Wurzel bis zur Kategorie selbst. */
function ancestry(byId, id) {
  const chain = [];
  let current = byId.get(id);
  while (current && chain.length < MAX_DEPTH) {
    chain.unshift(current);
    current = current.parent_id ? byId.get(current.parent_id) : null;
  }
  return chain;
}

/** Namen von der Wurzel bis zur Kategorie, z. B. ['Mobilität', 'Auto', 'Tanken']. */
const pathNames = (byId, id) => ancestry(byId, id).map((c) => c.name);

/** Pfad als Text, z. B. „Mobilität › Auto › Tanken“. */
const pathText = (byId, id, fallback = 'Ohne Kategorie') => (byId.has(id) ? pathNames(byId, id).join(SEPARATOR) : fallback);

/** Die Kategorie und alle darunter liegenden (als Set von IDs). */
function withDescendants(categories, id) {
  const children = new Map();
  for (const c of categories) {
    if (!c.parent_id) continue;
    if (!children.has(c.parent_id)) children.set(c.parent_id, []);
    children.get(c.parent_id).push(c.id);
  }
  const result = new Set([id]);
  const queue = [id];
  while (queue.length) {
    for (const child of children.get(queue.shift()) || []) {
      if (!result.has(child)) {
        result.add(child);
        queue.push(child);
      }
    }
  }
  return result;
}

/** „Einkauf“ (Geschäft Pflicht) gilt auch für alle Unterkategorien. */
const isShopping = (byId, id) => ancestry(byId, id).some((c) => c.merchant_required);

/** Archiviert ist eine Kategorie auch, wenn eine übergeordnete archiviert ist. */
const isArchived = (byId, id) => ancestry(byId, id).some((c) => c.archived);

/** Vergleich zweier Namenspfade – ergibt eine Sortierung wie im Baum (Eltern vor Kindern). */
function comparePaths(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const cmp = a[i].localeCompare(b[i], 'de');
    if (cmp) return cmp;
  }
  return a.length - b.length;
}

/**
 * Kategorien als Baum sortieren und mit `path` (Namen), `label` (Pfad als Text),
 * `depth` und `shopping` (geerbt) anreichern. `byId` muss alle Kategorien enthalten,
 * damit auch Pfade über nicht mitgelieferte Eltern stimmen.
 */
function decorate(byId, categories) {
  return categories
    .map((c) => {
      const path = pathNames(byId, c.id);
      return { ...c, path, label: path.join(SEPARATOR), depth: path.length - 1, shopping: isShopping(byId, c.id) };
    })
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'income' ? -1 : 1) || comparePaths(a.path, b.path));
}

module.exports = { SEPARATOR, ancestry, pathNames, pathText, withDescendants, isShopping, isArchived, comparePaths, decorate };
