'use strict';

const { DEFAULT_SHOPPING } = require('./seed');

/**
 * Anpassungen am Datenbestand zwischen Versionen. Jede Migration läuft genau
 * einmal (vermerkt in meta.json als migrations_done) und muss wiederholbar sein.
 */
const MIGRATIONS = [
  {
    id: '2026-10-categories-merchant-required',
    // Kategorien bekommen das Feld merchant_required („Einkauf“).
    async run(storage) {
      for (const c of await storage.findAll('categories')) {
        if (c.merchant_required !== undefined) continue;
        const shopping = c.owner_id === null && c.kind === 'expense' && DEFAULT_SHOPPING.includes(c.name);
        await storage.update('categories', c.id, { merchant_required: shopping });
      }
    },
  },
  {
    id: '2026-12-category-tree-and-item-categories',
    /*
     * Unterkategorien und Kategorien je Position (F-13b, F-28a):
     * - Kategorien bekommen parent_id (bisher alle oberste Ebene).
     * - Jede Ausgabe besteht aus Positionen mit Kategorie. Vorhandene Positionen erhalten
     *   die Kategorie der Buchung; weicht ihre Summe vom Betrag ab, kommt eine Position
     *   „Übrige Positionen“ dazu. Ausgaben ohne Positionen bekommen eine Position mit
     *   Beschreibung und Betrag. Der Betrag jeder Buchung bleibt unverändert.
     * - Ausgaben-Vorlagen (regelmäßig) ebenso.
     */
    async run(storage) {
      for (const c of await storage.findAll('categories')) {
        if (c.parent_id === undefined) await storage.update('categories', c.id, { parent_id: null });
      }
      for (const t of await storage.findAll('transactions', { type: 'expense' })) {
        const items = toPositions(t.items, t.category_id, t.description, -t.amount_cents);
        if (items) await storage.update('transactions', t.id, { items, category_id: null });
      }
      for (const r of await storage.findAll('recurring', { type: 'expense' })) {
        const items = toPositions(r.items, r.category_id, r.description, r.amount_cents);
        if (items) await storage.update('recurring', r.id, { items, category_id: null });
      }
    },
  },
];

/**
 * Positionen mit Kategorie für eine Ausgabe (`total` = Betrag in Cent, positiv);
 * null, wenn schon alles stimmt (wiederholbar).
 */
function toPositions(items, categoryId, description, total) {
  const list = Array.isArray(items) ? items : [];
  if (list.length && list.every((i) => i.category_id !== undefined)) return null;
  if (!list.length) {
    return [{ name: description, quantity: 1, unit_price_cents: total, total_cents: total, category_id: categoryId ?? null }];
  }
  const result = list.map((i) => ({ ...i, category_id: i.category_id ?? categoryId ?? null }));
  const rest = total - result.reduce((sum, i) => sum + i.total_cents, 0);
  if (rest) {
    result.push({ name: 'Übrige Positionen', quantity: 1, unit_price_cents: rest, total_cents: rest, category_id: categoryId ?? null });
  }
  return result;
}

async function migrate(storage) {
  const done = new Set(storage.getMeta('migrations_done') || []);
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    await storage.transaction(async () => {
      await m.run(storage);
      done.add(m.id);
      await storage.setMeta('migrations_done', [...done]);
    });
  }
}

module.exports = { migrate, MIGRATIONS };
