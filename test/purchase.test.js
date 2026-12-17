'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const session = require('express-session');
const { setup, user, account, expenseCategory } = require('./helpers');
const tx = require('../src/services/transactions');
const recurring = require('../src/services/recurring');
const categories = require('../src/services/categories');
const { loadContext, monthlySummary } = require('../src/services/overview');
const { articleStats } = require('../src/services/articles');
const { articleSuggestions } = require('../src/services/articleMemory');
const { migrate } = require('../src/storage/migrations');
const { createStorage } = require('../src/storage');
const { ValidationError } = require('../src/utils/errors');
const { createApp } = require('../src/app');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const upload = (buffer = JPEG, name = 'kassenzettel.jpg') => ({ buffer, size: buffer.length, originalname: name });

async function shop(t) {
  const env = await setup();
  t.after(env.cleanup);
  const a = await user(env.repos, 'anna');
  const b = await user(env.repos, 'ben');
  const giro = await account(env.repos, 'Giro', [a.id], { opening_balance_cents: 100000 });
  const cats = await env.repos.categories.findAll({ kind: 'expense' });
  const food = cats.find((c) => c.name === 'Lebensmittel');
  const rent = cats.find((c) => c.name === 'Wohnen');
  const base = { type: 'expense', category_id: await expenseCategory(env.repos), date: '2026-10-02', amount: '23,47', description: 'Wocheneinkauf', account_id: giro.id };
  return { ...env, a, b, giro, food, rent, base };
}

test('Standard-Kategorien: Lebensmittel ist Einkauf, Wohnen nicht', async (t) => {
  const s = await shop(t);
  assert.equal(s.food.merchant_required, true);
  assert.equal(s.rent.merchant_required, false);
});

test('Geschäft ist Pflicht nur bei Einkaufs-Kategorien', async (t) => {
  const s = await shop(t);
  const actor = { userId: s.a.id };
  await assert.rejects(tx.createBooking(s.repos, actor, { ...s.base, category_id: s.food.id }), /Geschäft/);
  const ok = await tx.createBooking(s.repos, actor, { ...s.base, category_id: s.food.id, merchant: '  Edeka   Markt ' });
  assert.equal(ok.merchant, 'Edeka Markt');
  const rent = await tx.createBooking(s.repos, actor, { ...s.base, category_id: s.rent.id });
  assert.equal(rent.merchant, '');
  // Automatisch erzeugte (regelmäßige) Buchungen scheitern nicht am fehlenden Geschäft
  await tx.createBooking(s.repos, { userId: s.a.id, system: true }, { ...s.base, category_id: s.food.id });
  // Einnahmen haben kein Geschäft
  const salary = (await s.repos.categories.findAll({ kind: 'income' }))[0];
  const income = await tx.createBooking(s.repos, actor, { ...s.base, type: 'income', category_id: salary.id, merchant: 'X' });
  assert.equal(income.merchant, undefined);
  // „Einkauf“ gilt auch für Unterkategorien – und für eine Ausgabe, sobald eine Position eine solche Kategorie hat
  const veg = await categories.createCategory(s.repos, s.a.id, { name: 'Gemüse', parent_id: s.food.id });
  assert.equal(veg.kind, 'expense');
  const mixed = { ...s.base, item_name: ['Lampe', 'Tomaten'], item_qty: ['1', '1'], item_price: ['20', '2'], item_category: [s.rent.id, veg.id] };
  await assert.rejects(tx.createBooking(s.repos, actor, mixed), /„Gemüse“ ist es Pflicht/);
  await tx.createBooking(s.repos, actor, { ...mixed, merchant: 'Markt' });
});

test('Einkaufs-Einstellung umschalten (eigene und Standard-Kategorien)', async (t) => {
  const s = await shop(t);
  await categories.setMerchantRequired(s.repos, s.a.id, s.rent.id, true);
  assert.equal((await s.repos.categories.findById(s.rent.id)).merchant_required, true);
  const own = await categories.createCategory(s.repos, s.a.id, { name: 'Baumarkt', kind: 'expense', shopping: '1' });
  assert.equal(own.merchant_required, true);
  await assert.rejects(categories.setMerchantRequired(s.repos, s.b.id, own.id, false)); // fremde eigene Kategorie
  const income = (await s.repos.categories.findAll({ kind: 'income' }))[0];
  await assert.rejects(categories.setMerchantRequired(s.repos, s.a.id, income.id, true), ValidationError);
});

test('Positionen mit Kategorie: Betrag ist die Summe, Kategorie ist Pflicht', async (t) => {
  const s = await shop(t);
  const actor = { userId: s.a.id };
  const row = await tx.createBooking(s.repos, actor, {
    ...s.base, amount: '999', merchant: 'Edeka', // Betrag aus dem Formular wird bei Positionen ignoriert
    item_name: ['Milch', 'Butter', 'Pfand', ''], item_qty: ['2', '1', '1', '1'], item_price: ['1,19', '2,49', '-0,25', ''],
    item_category: [s.food.id, s.food.id, s.food.id, ''],
  });
  assert.equal(row.amount_cents, -462);
  assert.equal(row.category_id, null); // die Ausgabe selbst hat keine Kategorie mehr
  assert.deepEqual(row.items.map((i) => [i.name, i.quantity, i.unit_price_cents, i.total_cents, i.category_id === s.food.id]),
    [['Milch', 2, 119, 238, true], ['Butter', 1, 249, 249, true], ['Pfand', 1, -25, -25, true]]);

  const one = (extra) => ({ ...s.base, item_name: ['Käse'], item_qty: ['1'], item_price: ['1'], item_category: [s.food.id], merchant: 'X', ...extra });
  await assert.rejects(tx.createBooking(s.repos, actor, one({ item_qty: ['x'] })), /Menge/);
  for (const qty of ['0,5', '1.5', '0', '-1']) await assert.rejects(tx.createBooking(s.repos, actor, one({ item_qty: [qty] })), /ganze Zahl/);
  await assert.rejects(tx.createBooking(s.repos, actor, one({ item_category: [''] })), /Bitte eine Kategorie wählen/);
  const income = (await s.repos.categories.findAll({ kind: 'income' }))[0];
  await assert.rejects(tx.createBooking(s.repos, actor, one({ item_category: [income.id] })), /Kategorie ist ungültig/);
  await assert.rejects(tx.createBooking(s.repos, actor, one({ item_price: ['-1'] })), /größer als 0/);
  // Eine einzelne Position ohne Namen heißt wie die Beschreibung; bei mehreren braucht jede einen Namen
  const single = await tx.createBooking(s.repos, actor, one({ item_name: [''] }));
  assert.equal(single.items[0].name, 'Wocheneinkauf');
  await assert.rejects(tx.createBooking(s.repos, actor, one({ item_name: ['', 'Brot'], item_qty: ['1', '1'], item_price: ['1', '2'], item_category: [s.food.id, s.food.id] })), /jede einen Namen/);
  // Ohne Positionen und ohne Betrag geht es nicht
  const { amount, ...noAmount } = s.base;
  await assert.rejects(tx.createBooking(s.repos, actor, noAmount), /mindestens eine Position/);
});

test('Gedächtnis: zuletzt verwendete Kategorie eines Artikels wird übernommen', async (t) => {
  const s = await shop(t);
  const actor = { userId: s.a.id };
  const drugstore = await categories.createCategory(s.repos, s.a.id, { name: 'Drogerie', kind: 'expense' });
  await tx.createBooking(s.repos, actor, { ...s.base, date: '2026-10-01', item_name: ['Klopapier'], item_qty: ['1'], item_price: ['3'], item_category: [s.rent.id] });
  await tx.createBooking(s.repos, actor, { ...s.base, date: '2026-10-02', item_name: ['Klopapier'], item_qty: ['1'], item_price: ['3'], item_category: [drugstore.id] });
  // Ohne Kategorie: wird aus dem Gedächtnis gefüllt (Groß-/Kleinschreibung egal)
  const row = await tx.createBooking(s.repos, actor, { ...s.base, date: '2026-10-03', item_name: ['  KLOPAPIER '], item_qty: ['1'], item_price: ['3'], item_category: [''] });
  assert.equal(row.items[0].category_id, drugstore.id);
  const memory = await articleSuggestions(s.repos, s.a.id, new Set([drugstore.id, s.rent.id]));
  assert.equal(memory.suggest('klopapier'), drugstore.id);
  assert.deepEqual(memory.names, ['KLOPAPIER']); // zuletzt verwendete Schreibweise
  // Unbekannter Artikel ohne Kategorie bleibt ein Fehler
  await assert.rejects(tx.createBooking(s.repos, actor, { ...s.base, item_name: ['Neu'], item_qty: ['1'], item_price: ['1'], item_category: [''] }), /Kategorie wählen/);
});

test('Kassenzettel: speichern, ersetzen, entfernen, mit Buchung löschen', async (t) => {
  const s = await shop(t);
  const files = () => fs.readdirSync(path.join(s.dir, 'uploads'));
  const row = await tx.createBooking(s.repos, { userId: s.a.id }, { ...s.base, receiptUpload: upload() });
  assert.equal(row.receipt.mime, 'image/jpeg');
  assert.equal(row.receipt.original_name, 'kassenzettel.jpg');
  assert.deepEqual(files(), [row.receipt.file]);

  await assert.rejects(tx.createBooking(s.repos, { userId: s.a.id }, { ...s.base, receiptUpload: upload(Buffer.from('<script>alert(1)</script>')) }), /Foto/);
  assert.equal(files().length, 1);

  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(100, 32)]);
  const replaced = await tx.updateTransaction(s.repos, s.a.id, row.id, { ...s.base, receiptUpload: upload(pdf, 'beleg.pdf') });
  assert.equal(replaced.receipt.mime, 'application/pdf');
  assert.deepEqual(files(), [replaced.receipt.file]);

  const kept = await tx.updateTransaction(s.repos, s.a.id, row.id, { ...s.base, description: 'neu' });
  assert.equal(kept.receipt.file, replaced.receipt.file); // ohne neue Datei bleibt der Beleg

  const removed = await tx.updateTransaction(s.repos, s.a.id, row.id, { ...s.base, remove_receipt: '1' });
  assert.equal(removed.receipt, null);
  assert.deepEqual(files(), []);

  const again = await tx.createBooking(s.repos, { userId: s.a.id }, { ...s.base, receiptUpload: upload() });
  await tx.deleteTransaction(s.repos, s.a.id, again.id);
  assert.deepEqual(files(), []);
});

test('Regelmäßige Ausgabe: Positionen und Geschäft werden übernommen, Beleg nicht erlaubt', async (t) => {
  const s = await shop(t);
  const form = {
    ...s.base, merchant: 'Bäckerei', recurring: '1', interval_count: '1', interval_unit: 'week',
    item_name: ['Brot', 'Brötchen'], item_qty: ['1', '6'], item_price: ['3', '0,50'], item_category: [s.food.id, s.food.id],
  };
  await assert.rejects(recurring.createFromForm(s.repos, s.a.id, { ...form, receiptUpload: upload() }), /Kassenzettel/);
  const { recurring: rec } = await recurring.createFromForm(s.repos, s.a.id, form, '2026-10-16');
  assert.equal(rec.merchant, 'Bäckerei');
  assert.equal(rec.amount_cents, 600);
  assert.deepEqual(rec.items.map((i) => [i.name, i.total_cents]), [['Brot', 300], ['Brötchen', 300]]);
  const rows = await s.repos.transactions.findAll({ recurring_id: rec.id });
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.merchant === 'Bäckerei' && r.amount_cents === -600 && r.items.length === 2 && r.items[0].category_id === s.food.id));
  // Vorlage bearbeiten: Positionen ändern
  const saved = await recurring.updateRecurring(s.repos, s.a.id, rec.id, {
    description: 'Bäcker', merchant: 'Bäckerei', interval_count: '1', interval_unit: 'week',
    item_name: ['Brot'], item_qty: ['1'], item_price: ['4'], item_category: [s.food.id],
  });
  assert.equal(saved.amount_cents, 400);
  assert.equal(saved.items.length, 1);
});

test('Migration ergänzt merchant_required bei bestehenden Kategorien', async (t) => {
  const s = await shop(t);
  for (const c of await s.repos.categories.findAll()) {
    await s.storage.update('categories', c.id, { merchant_required: undefined });
  }
  await s.storage.setMeta('migrations_done', []);
  const reloaded = await createStorage({ storage: 'json', dataDir: s.dir });
  const food = await reloaded.findById('categories', s.food.id);
  assert.equal(food.merchant_required, true);
  assert.equal((await reloaded.findById('categories', s.rent.id)).merchant_required, false);
  await migrate(reloaded); // erneut ausführen ändert nichts
});

test('Auswertungen: Ausgaben nach Geschäft und Artikel', async (t) => {
  const s = await shop(t);
  const actor = { userId: s.a.id };
  const buy = (date, merchant, amount, items) => tx.createBooking(s.repos, actor, {
    ...s.base, date, merchant, amount,
    item_name: items.map((i) => i[0]), item_qty: items.map((i) => i[1]), item_price: items.map((i) => i[2]),
    item_category: items.map(() => s.food.id),
  });
  await buy('2026-10-01', 'Edeka', '5', [['Milch', '2', '1,19'], ['Brot', '1', '2,50']]);
  await buy('2026-10-08', 'Aldi', '3', [['milch ', '3', '0,99']]);
  await buy('2026-10-09', '', '7', []);

  const ctx = await loadContext(s.repos, s.a.id);
  const month = monthlySummary(ctx, 2026, 10);
  assert.deepEqual(month.expenseByMerchant.map((m) => [m.name, m.sum]), [['Ohne Geschäft', -700], ['Edeka', -488], ['Aldi', -297]]);
  // Kategorien über die Positionen; die Ausgabe ohne Positionen zählt zu ihrer Kategorie
  assert.deepEqual(month.expenseByCategory.map((c) => [c.name, c.sum]), [['Lebensmittel', -785], ['Sonstige Ausgaben', -700]]);

  const stats = articleStats(ctx, { from: '2026-10-01', to: '2026-10-31' });
  const milk = stats.items.find((i) => i.name.trim() === 'milch');
  assert.equal(milk.purchases, 2);
  assert.equal(milk.quantity, 5);
  assert.equal(milk.total_cents, 238 + 297);
  assert.equal(milk.avg_unit_cents, Math.round(535 / 5));
  assert.deepEqual([milk.min_unit_cents, milk.max_unit_cents], [99, 119]);
  assert.equal(milk.last.merchant, 'Aldi');
  assert.deepEqual(milk.merchants.sort(), ['Aldi', 'Edeka']);
  assert.equal(articleStats(ctx, { from: '2026-10-01', to: '2026-10-31', query: 'BROT' }).items.length, 1);
});

test('HTTP: Ausgabe mit Kassenzettel hochladen, ansehen, Zugriffsschutz', async (t) => {
  const s = await shop(t);
  const app = createApp({ config: { sessionSecret: 'test', cookieSecure: false, dataDir: s.dir }, repos: s.repos, sessionStore: new session.MemoryStore() });
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;

  const login = async (username) => {
    const res = await fetch(`${base}/login`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `username=${username}&password=geheim123` });
    const cookie = res.headers.get('set-cookie').split(';')[0];
    const html = await (await fetch(`${base}/buchungen/neu?typ=ausgabe`, { headers: { cookie } })).text();
    return { cookie, csrf: /name="_csrf" value="([^"]+)"/.exec(html)[1], html };
  };
  const anna = await login('anna');
  assert.match(anna.html, /enctype="multipart\/form-data"/);
  assert.match(anna.html, /data-shopping/);
  assert.match(anna.html, /name="item_category"/);
  assert.doesNotMatch(anna.html, /name="category_id"/); // Ausgaben: Kategorie je Position

  const form = new FormData();
  for (const [k, v] of Object.entries({ _csrf: anna.csrf, type: 'expense', date: '2026-10-02', description: 'Einkauf', account_id: s.giro.id, merchant: 'Edeka' })) form.append(k, v);
  form.append('item_name', 'Milch'); form.append('item_qty', '1'); form.append('item_price', '1,19'); form.append('item_category', s.food.id);
  form.append('item_name', 'Käse'); form.append('item_qty', '1'); form.append('item_price', '3,80'); form.append('item_category', s.food.id);
  form.append('receipt', new Blob([JPEG], { type: 'image/jpeg' }), 'bon.jpg');
  const res = await fetch(`${base}/buchungen`, { method: 'POST', body: form, redirect: 'manual', headers: { cookie: anna.cookie } });
  assert.equal(res.status, 302);

  const row = (await s.repos.transactions.findAll())[0];
  assert.equal(row.merchant, 'Edeka');
  assert.equal(row.items.length, 2);
  const receipt = await fetch(`${base}/buchungen/${row.id}/beleg`, { headers: { cookie: anna.cookie } });
  assert.equal(receipt.status, 200);
  assert.equal(receipt.headers.get('content-type'), 'image/jpeg');
  assert.equal(receipt.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(Buffer.from(await receipt.arrayBuffer()).length, JPEG.length);

  const ben = await login('ben');
  assert.equal((await fetch(`${base}/buchungen/${row.id}/beleg`, { headers: { cookie: ben.cookie } })).status, 404);
  assert.equal((await fetch(`${base}/buchungen/${row.id}/beleg`, { redirect: 'manual' })).headers.get('location'), '/login'); // nicht angemeldet → Login

  // Ohne CSRF-Token wird auch ein Upload abgelehnt
  const noCsrf = new FormData();
  noCsrf.append('type', 'expense');
  noCsrf.append('receipt', new Blob([JPEG]), 'x.jpg');
  assert.equal((await fetch(`${base}/buchungen`, { method: 'POST', body: noCsrf, headers: { cookie: anna.cookie } })).status, 403);

  const list = await (await fetch(`${base}/buchungen?monat=2026-10&geschaeft=Edeka`, { headers: { cookie: anna.cookie } })).text();
  assert.match(list, /🧾/);
  assert.match(list, /2 Artikel/);
  const csv = await (await fetch(`${base}/buchungen/export.csv?alle=1`, { headers: { cookie: anna.cookie } })).text();
  assert.match(csv, /;Lebensmittel;Edeka;Einkauf;;-4,99;"Milch \(1 × 1,19\); Käse \(1 × 3,80\)";ja;/);
  const month = await (await fetch(`${base}/monat/2026/10`, { headers: { cookie: anna.cookie } })).text();
  assert.match(month, /Ausgaben nach Geschäft/);
  const report = await (await fetch(`${base}/auswertung?artikel=milch`, { headers: { cookie: anna.cookie } })).text();
  assert.match(report, /Milch/);
});
