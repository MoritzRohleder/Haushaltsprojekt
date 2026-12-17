'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, user, account, expenseCategory } = require('./helpers');
const categories = require('../src/services/categories');
const preferences = require('../src/services/preferences');
const tx = require('../src/services/transactions');
const { visibleCategories } = require('../src/services/visibility');
const { loadContext, monthlySummary } = require('../src/services/overview');
const { migrate } = require('../src/storage/migrations');
const { createStorage } = require('../src/storage');
const tree = require('../src/services/categoryTree');

async function env(t) {
  const e = await setup();
  t.after(e.cleanup);
  const a = await user(e.repos, 'anna');
  const b = await user(e.repos, 'ben');
  const giro = await account(e.repos, 'Giro', [a.id]);
  const mobility = (await e.repos.categories.findAll({ kind: 'expense' })).find((c) => c.name === 'Mobilität');
  return { ...e, a, b, giro, mobility };
}

test('Unterkategorien beliebig tief: Pfad, Art von der Oberkategorie, Sortierung als Baum', async (t) => {
  const s = await env(t);
  const car = await categories.createCategory(s.repos, s.a.id, { name: 'Auto', parent_id: s.mobility.id, kind: 'income' });
  assert.equal(car.kind, 'expense'); // Art kommt immer von der Oberkategorie
  const fuel = await categories.createCategory(s.repos, s.a.id, { name: 'Tanken', parent_id: car.id });
  const list = await visibleCategories(s.repos, s.a.id, { kind: 'expense' });
  const labels = list.map((c) => c.label);
  assert.ok(labels.includes('Mobilität › Auto › Tanken'));
  assert.ok(labels.indexOf('Mobilität') < labels.indexOf('Mobilität › Auto'));
  assert.ok(labels.indexOf('Mobilität › Auto') < labels.indexOf('Mobilität › Auto › Tanken'));
  assert.equal(list.find((c) => c.id === fuel.id).depth, 2);
});

test('Verschieben ohne Kreise, Löschen nur ohne Unterkategorien, fremde Oberkategorie nur bei Mitinhabern', async (t) => {
  const s = await env(t);
  const car = await categories.createCategory(s.repos, s.a.id, { name: 'Auto', parent_id: s.mobility.id });
  const fuel = await categories.createCategory(s.repos, s.a.id, { name: 'Tanken', parent_id: car.id });
  await assert.rejects(categories.renameCategory(s.repos, s.a.id, car.id, { name: 'Auto', parent_id: fuel.id }), /unter sich selbst/);
  await assert.rejects(categories.deleteCategory(s.repos, s.a.id, car.id), /Unterkategorien/);
  // nach oben verschieben
  await categories.renameCategory(s.repos, s.a.id, fuel.id, { name: 'Tankstelle', parent_id: s.mobility.id });
  assert.equal((await s.repos.categories.findById(fuel.id)).parent_id, s.mobility.id);
  // ben teilt kein Konto mit anna → darf annas Kategorie nicht als Oberkategorie nehmen
  await assert.rejects(categories.createCategory(s.repos, s.b.id, { name: 'X', parent_id: car.id }), /Oberkategorie ist ungültig/);
  // Art muss passen
  const salary = (await s.repos.categories.findAll({ kind: 'income' }))[0];
  await assert.rejects(categories.renameCategory(s.repos, s.a.id, car.id, { name: 'Auto', parent_id: salary.id }), /dieselbe Art/);
});

test('Ausblenden und Archivieren wirken auf Unterkategorien; Einkauf wird geerbt', async (t) => {
  const s = await env(t);
  const car = await categories.createCategory(s.repos, s.a.id, { name: 'Auto', parent_id: s.mobility.id });
  const ids = async (opts) => (await visibleCategories(s.repos, s.a.id, { kind: 'expense', ...opts })).map((c) => c.id);
  await preferences.setCategoryHidden(s.repos, s.a.id, s.mobility.id, true);
  assert.ok(!(await ids()).includes(car.id));
  assert.ok((await ids({ includeHidden: true })).includes(car.id));
  await preferences.setCategoryHidden(s.repos, s.a.id, s.mobility.id, false);
  await categories.setMerchantRequired(s.repos, s.a.id, s.mobility.id, true);
  assert.equal((await visibleCategories(s.repos, s.a.id)).find((c) => c.id === car.id).shopping, true);
  const parent = await categories.createCategory(s.repos, s.a.id, { name: 'Hobby', kind: 'expense' });
  const child = await categories.createCategory(s.repos, s.a.id, { name: 'Modellbau', parent_id: parent.id });
  await categories.setArchived(s.repos, s.a.id, parent.id, true);
  assert.ok(!(await ids()).includes(child.id));
});

test('Auswertung: Summen je Kategorie werden im Baum nach oben addiert', async (t) => {
  const s = await env(t);
  const car = await categories.createCategory(s.repos, s.a.id, { name: 'Auto', parent_id: s.mobility.id });
  const fuel = await categories.createCategory(s.repos, s.a.id, { name: 'Tanken', parent_id: car.id });
  const food = await expenseCategory(s.repos, 'Lebensmittel');
  await tx.createBooking(s.repos, { userId: s.a.id }, {
    type: 'expense', date: '2026-10-05', description: 'Tankstelle', account_id: s.giro.id, merchant: 'Aral',
    item_name: ['Super', 'Brötchen'], item_qty: ['1', '2'], item_price: ['60', '0,50'], item_category: [fuel.id, food],
  });
  await tx.createBooking(s.repos, { userId: s.a.id }, {
    type: 'expense', date: '2026-10-06', description: 'Bahn', account_id: s.giro.id, amount: '20', category_id: s.mobility.id,
  });
  const ctx = await loadContext(s.repos, s.a.id);
  const month = monthlySummary(ctx, 2026, 10);
  const flat = (nodes, depth = 0) => nodes.flatMap((n) => [[depth, n.name, n.sum], ...flat(n.children, depth + 1)]);
  assert.deepEqual(flat(month.expenseByCategory), [
    [0, 'Mobilität', -8000], [1, 'Auto', -6000], [2, 'Tanken', -6000],
    [0, 'Lebensmittel', -100],
  ]);
  // Eine Ausgabe, mehrere Kategorien – in der Liste beide zu sehen
  const station = ctx.rows.find((r) => r.description === 'Tankstelle');
  assert.deepEqual(ctx.categoryLabels(station), ['Mobilität › Auto › Tanken', 'Lebensmittel']);
  assert.equal(tree.pathText(ctx.categoriesById, fuel.id), 'Mobilität › Auto › Tanken');
});

test('Migration: bestehende Ausgaben bekommen Positionen mit Kategorie, Beträge bleiben gleich', async (t) => {
  const s = await env(t);
  const food = await expenseCategory(s.repos, 'Lebensmittel');
  // Datenstand wie vor der Umstellung
  const old = [
    { type: 'expense', account_id: s.giro.id, date: '2026-10-01', amount_cents: -1000, category_id: food, description: 'Ohne Artikel', items: [] },
    { type: 'expense', account_id: s.giro.id, date: '2026-10-02', amount_cents: -1000, category_id: food, description: 'Mit Artikeln',
      items: [{ name: 'Milch', quantity: 2, unit_price_cents: 119, total_cents: 238 }] },
    { type: 'income', account_id: s.giro.id, date: '2026-10-03', amount_cents: 5000, category_id: null, description: 'Einnahme' },
  ];
  for (const row of old) await s.storage.insert('transactions', { ...row, created_by: s.a.id });
  await s.storage.insert('recurring', { type: 'expense', account_id: s.giro.id, amount_cents: 999, category_id: food, description: 'Abo', interval_count: 1, interval_unit: 'month', start_date: '2026-10-01', active: true });
  await s.storage.setMeta('migrations_done', ['2026-10-categories-merchant-required']);

  const storage = await createStorage({ storage: 'json', dataDir: s.dir });
  const rows = await storage.findAll('transactions');
  const plain = rows.find((r) => r.description === 'Ohne Artikel');
  assert.equal(plain.amount_cents, -1000);
  assert.equal(plain.category_id, null);
  assert.deepEqual(plain.items.map((i) => [i.name, i.total_cents, i.category_id]), [['Ohne Artikel', 1000, food]]);
  const withItems = rows.find((r) => r.description === 'Mit Artikeln');
  assert.deepEqual(withItems.items.map((i) => [i.name, i.total_cents, i.category_id]), [['Milch', 238, food], ['Übrige Positionen', 762, food]]);
  assert.equal(rows.find((r) => r.type === 'income').items, undefined);
  const rec = (await storage.findAll('recurring'))[0];
  assert.deepEqual(rec.items.map((i) => [i.name, i.total_cents, i.category_id]), [['Abo', 999, food]]);
  assert.ok((await storage.findAll('categories')).every((c) => c.parent_id === null));
  await migrate(storage); // erneut ausführen ändert nichts
  assert.equal((await storage.findAll('transactions')).find((r) => r.description === 'Mit Artikeln').items.length, 2);
});
