'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const session = require('express-session');
const { setup, expenseCategory } = require('./helpers');
const { createApp } = require('../src/app');
const { today } = require('../src/utils/dates');

/** Kleiner Browser-Ersatz: merkt sich das Session-Cookie und liest CSRF-Tokens aus. */
function client(base) {
  let cookie = '';
  async function request(path, { method = 'GET', form } = {}) {
    const res = await fetch(base + path, {
      method,
      redirect: 'manual',
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { status: res.status, location: res.headers.get('location'), html: await res.text() };
  }
  async function csrf(path) {
    const { html } = await request(path);
    return /name="_csrf" value="([^"]+)"/.exec(html)?.[1];
  }
  return { request, csrf, cookie: () => cookie };
}

async function start(t) {
  const env = await setup();
  const app = createApp({
    config: { sessionSecret: 'test', cookieSecure: false, dataDir: env.dir },
    repos: env.repos,
    sessionStore: new session.MemoryStore(),
  });
  const server = app.listen(0);
  t.after(() => { server.close(); return env.cleanup(); });
  return { ...env, base: `http://localhost:${server.address().port}` };
}

test('Kompletter Ablauf: Registrieren, Konto, Buchungen, Anlage, Übersicht', async (t) => {
  const { base, repos } = await start(t);
  const anna = client(base);

  assert.equal((await anna.request('/')).location, '/login');

  let res = await anna.request('/registrieren', { method: 'POST', form: { username: 'anna', password: 'geheim123', passwordRepeat: 'geheim123' } });
  assert.equal(res.status, 302);
  assert.match((await anna.request('/')).html, /Lege dein erstes Konto an/);

  // Konto anlegen
  const userId = (await repos.users.findAll())[0].id;
  res = await anna.request('/konten', {
    method: 'POST',
    form: { _csrf: await anna.csrf('/konten/neu'), name: 'Giro', type: 'giro', opening_balance: '1.000,00', opening_date: '2026-01-01', owner_ids: userId },
  });
  assert.equal(res.status, 302);
  const accountId = res.location.split('/').pop();

  // Ohne CSRF-Token wird nichts gespeichert
  res = await anna.request('/buchungen', { method: 'POST', form: { type: 'expense', date: '2026-01-02', amount: '5', description: 'X', account_id: accountId } });
  assert.equal(res.status, 403);

  // Ausgabe mit Fehler → Formular mit Meldung
  const token = await anna.csrf('/buchungen/neu?typ=ausgabe');
  res = await anna.request('/buchungen', { method: 'POST', form: { _csrf: token, type: 'expense', category_id: await expenseCategory(repos), date: '2026-01-02', amount: 'abc', description: 'Einkauf', account_id: accountId } });
  assert.equal(res.status, 400);
  assert.match(res.html, /kein gültiger Betrag/);

  res = await anna.request('/buchungen', { method: 'POST', form: { _csrf: token, type: 'expense', category_id: await expenseCategory(repos), date: '2026-01-02', amount: '86,40', description: 'Einkauf', account_id: accountId } });
  assert.equal(res.status, 302);

  // Anlage mit Startwert und Sparrate
  res = await anna.request('/anlagen', {
    method: 'POST',
    form: { _csrf: token, name: 'ETF', type: 'fund', start_value: '500', owner_ids: userId },
  });
  const assetId = res.location.split('/').pop();
  res = await anna.request('/buchungen', {
    method: 'POST',
    form: { _csrf: token, type: 'transfer', date: today(), amount: '100', description: 'Sparrate', from: `account:${accountId}`, to: `asset:${assetId}` },
  });
  assert.equal(res.status, 302);

  const konto = await anna.request(`/konten/${accountId}`);
  assert.match(konto.html, /813,60/); // 1.000 − 86,40 − 100
  const anlage = await anna.request(`/anlagen/${assetId}`);
  assert.match(anlage.html, /600,00/);
  assert.match(anlage.html, /Einzahlung/);

  // Stand manuell aktualisieren → Korrektur sichtbar
  await anna.request(`/anlagen/${assetId}/stand`, { method: 'POST', form: { _csrf: token, value: '590' } });
  const liste = await anna.request('/anlagen');
  const heute = new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  assert.ok(liste.html.includes(heute));
  assert.match(liste.html, /Korrektur −10,00/);

  for (const page of ['/', '/monat/2026/1', '/buchungen?monat=2026-01', '/konten', '/wiederkehrend', '/kategorien', '/profil']) {
    assert.equal((await anna.request(page)).status, 200, page);
  }

  // Ein anderer Nutzer sieht Annas Konto nicht
  const ben = client(base);
  await ben.request('/registrieren', { method: 'POST', form: { username: 'ben', password: 'geheim123', passwordRepeat: 'geheim123' } });
  assert.equal((await ben.request(`/konten/${accountId}`)).status, 404);
  assert.equal((await ben.request(`/anlagen/${assetId}`)).status, 404);

  // Abmelden
  res = await anna.request('/logout', { method: 'POST', form: { _csrf: token } });
  assert.equal(res.location, '/login');
  assert.equal((await anna.request('/')).location, '/login');
});

test('Sicherheits-Header, Health-Check, Theme, Auswertung, Export, Nochmal buchen', async (t) => {
  const { base, repos } = await start(t);
  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
  const login = await fetch(`${base}/login`);
  assert.match(login.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(login.headers.get('x-frame-options'), 'DENY');

  const c = client(base);
  await c.request('/registrieren', { method: 'POST', form: { username: 'dora', password: 'geheim123', passwordRepeat: 'geheim123' } });
  const userId = (await repos.users.findAll())[0].id;
  const token = await c.csrf('/');

  // Theme umschalten (per fetch → 204) und wird beim nächsten Seitenaufruf gesetzt
  const res = await fetch(`${base}/einstellungen/darstellung`, {
    method: 'POST',
    headers: { cookie: c.cookie(), 'x-requested-with': 'fetch', 'x-csrf-token': token, 'content-type': 'application/x-www-form-urlencoded' },
    body: 'theme=dark',
  });
  assert.equal(res.status, 204);
  assert.match((await c.request('/')).html, /<html lang="de" data-theme="dark">/);
  await c.request('/einstellungen/darstellung', { method: 'POST', form: { _csrf: token, theme: 'light', back: '//evil.example' } })
    .then((r) => assert.equal(r.location, '/profil')); // kein Open Redirect

  // Buchung, Export, Nochmal buchen
  const acc = await c.request('/konten', { method: 'POST', form: { _csrf: token, name: 'Giro', type: 'giro', opening_balance: '0', opening_date: '2026-01-01', owner_ids: userId } });
  const accountId = acc.location.split('/').pop();
  await c.request('/buchungen', { method: 'POST', form: { _csrf: token, type: 'expense', category_id: await expenseCategory(repos), date: '2026-02-03', amount: '12,34', description: 'Bäcker; Brot', account_id: accountId } });
  const csv = await c.request('/buchungen/export.csv?alle=1');
  assert.match(csv.html, /03\.02\.2026;Giro;Ausgabe;Sonstige Ausgaben;;"Bäcker; Brot";;-12,34;"Bäcker; Brot \(1 × 12,34\)";;/);
  const rowId = (await repos.transactions.findAll())[0].id;
  const dup = await c.request(`/buchungen/neu?vorlage=${rowId}`);
  assert.match(dup.html, /value="12,34"/);
  assert.match(dup.html, /Bäcker; Brot/);

  assert.match((await c.request(`/konten/${accountId}`)).html, /class="help-link"[^>]*|href="\/handbuch\/Konten"/);
  assert.match((await c.request('/anlagen')).html, /href="\/handbuch\/Anlagen" class="help-link"/);
  for (const page of ['/auswertung', '/auswertung?monate=24', '/monat/2026/2', `/konten/${accountId}`, '/kategorien']) {
    assert.equal((await c.request(page)).status, 200, page);
  }
});

test('Login-Bremse greift über HTTP', async (t) => {
  const { base } = await start(t);
  const c = client(base);
  for (let i = 0; i < 5; i++) await c.request('/login', { method: 'POST', form: { username: 'x', password: 'falsch' } });
  const res = await c.request('/login', { method: 'POST', form: { username: 'x', password: 'falsch' } });
  assert.equal(res.status, 429);
  assert.match(res.html, /Zu viele Fehlversuche/);
});

test('Login mit falschem Passwort zeigt neutrale Meldung', async (t) => {
  const { base } = await start(t);
  const c = client(base);
  await c.request('/registrieren', { method: 'POST', form: { username: 'carla', password: 'geheim123', passwordRepeat: 'geheim123' } });
  const other = client(base);
  const res = await other.request('/login', { method: 'POST', form: { username: 'carla', password: 'falsch' } });
  assert.equal(res.status, 401);
  assert.match(res.html, /Nutzername oder Passwort falsch/);
  const ok = await other.request('/login', { method: 'POST', form: { username: 'CARLA', password: 'geheim123' } });
  assert.equal(ok.location, '/');
});

test('Mehrfachauswahl: mehrere Konten und Arten filtern, Export übernimmt die Auswahl', async (t) => {
  const { base, repos } = await start(t);
  const c = client(base);
  await c.request('/registrieren', { method: 'POST', form: { username: 'anna', password: 'geheim123', passwordRepeat: 'geheim123' } });
  const userId = (await repos.users.findAll())[0].id;
  const token = await c.csrf('/');
  const ids = {};
  for (const name of ['Giro', 'Bar', 'Tagesgeld']) {
    const r = await c.request('/konten', { method: 'POST', form: { _csrf: token, name, type: 'giro', opening_balance: '0', opening_date: '2026-01-01', owner_ids: userId } });
    ids[name] = r.location.split('/').pop();
    await c.request('/buchungen', { method: 'POST', form: { _csrf: token, type: 'expense', category_id: await expenseCategory(repos), date: '2026-02-03', amount: '5', description: `Ausgabe ${name}`, account_id: ids[name] } });
    await c.request('/buchungen', { method: 'POST', form: { _csrf: token, type: 'income', date: '2026-02-04', amount: '7', description: `Einnahme ${name}`, account_id: ids[name] } });
  }
  const list = (await c.request(`/buchungen?monat=2026-02&konto=${ids.Giro}&konto=${ids.Bar}&art=expense`)).html;
  assert.match(list, /Ausgabe Giro/);
  assert.match(list, /Ausgabe Bar/);
  assert.doesNotMatch(list, /Ausgabe Tagesgeld|Einnahme /);
  assert.match(list, /2 Buchungen/);
  assert.match(list, /<summary aria-label="Konto: Bar, Giro"|<summary aria-label="Konto: Giro, Bar"/);
  assert.match(list, new RegExp(`name="konto" value="${ids.Giro}"[^>]* checked`));
  assert.match(list, new RegExp(`export\\.csv\\?monat=2026-02&amp;konto=${ids.Giro}&amp;konto=${ids.Bar}&amp;art=expense`));

  const csv = (await c.request(`/buchungen/export.csv?monat=2026-02&konto=${ids.Giro}&konto=${ids.Bar}&art=expense&art=income`)).html;
  assert.equal(csv.trim().split('\n').length, 1 + 4);
  assert.equal((await c.request('/wiederkehrend?konto=x&konto=y&turnus=month&turnus=year&art=sparen&status=laufend')).status, 200);
});

test('Nach dem Erfassen geht es in die Ansicht des betroffenen Kontos; Ersteller sichtbar', async (t) => {
  const { base, repos } = await start(t);
  const anna = client(base);
  await anna.request('/registrieren', { method: 'POST', form: { username: 'anna', password: 'geheim123', passwordRepeat: 'geheim123' } });
  const ben = client(base);
  await ben.request('/registrieren', { method: 'POST', form: { username: 'ben', password: 'geheim123', passwordRepeat: 'geheim123' } });
  const users = await repos.users.findAll();
  const id = (name) => users.find((u) => u.username === name).id;
  const token = await anna.csrf('/');
  const make = async (name, owners) => (await anna.request('/konten', { method: 'POST', form: new URLSearchParams([
    ['_csrf', token], ['name', name], ['type', 'giro'], ['opening_balance', '0'], ['opening_date', '2026-01-01'],
    ...owners.map((o) => ['owner_ids', id(o)]),
  ]) })).location.split('/').pop();
  const giro = await make('Giro', ['anna']);
  const joint = await make('Gemeinsam', ['anna', 'ben']);

  let res = await anna.request('/buchungen', { method: 'POST', form: { _csrf: token, type: 'expense', category_id: await expenseCategory(repos), date: '2026-02-03', amount: '5', description: 'Brot', account_id: joint } });
  assert.equal(res.location, `/konten/${joint}`);
  res = await anna.request('/buchungen', { method: 'POST', form: { _csrf: token, type: 'transfer', date: '2026-02-04', amount: '50', description: 'Umbuchung', from: `account:${giro}`, to: `account:${joint}` } });
  assert.equal(res.location, `/konten/${giro}`);
  res = await anna.request('/buchungen', { method: 'POST', form: { _csrf: token, type: 'income', date: '2026-02-05', amount: '9', description: 'Erstattung', account_id: giro, weitere: '1' } });
  assert.match(res.location, /^\/buchungen\/neu\?typ=einnahme/); // „Speichern und weitere“ bleibt im Formular

  // Ben sieht auf dem Gemeinschaftskonto, dass anna die Einträge gemacht hat
  const page = (await ben.request(`/konten/${joint}`)).html;
  assert.match(page, /Brot[\s\S]*?👤 anna/);
  assert.match(page, /Umbuchung[\s\S]*?👤 anna/);
  // Auf ihrem eigenen Konto sieht anna bei normalen Buchungen keinen Ersteller, bei Transfers schon
  const own = (await anna.request(`/konten/${giro}`)).html;
  const ownBooking = own.split('</tr>').find((row) => row.includes('Erstattung'));
  assert.ok(ownBooking);
  assert.doesNotMatch(ownBooking, /title="erfasst von/);
  assert.match(own, /Umbuchung[\s\S]*?👤 anna/);

  // Farblich hervorgehoben: für ben sind annas Einträge auf dem Gemeinschaftskonto „von jemand anderem“
  assert.equal((page.match(/class="row-[a-z]+ by-other"/g) || []).length, 2);
  const annasView = (await anna.request(`/konten/${joint}`)).html;
  assert.doesNotMatch(annasView, /by-other/); // die eigenen Einträge nicht
  // Bens eigener Eintrag wird bei anna hervorgehoben
  const benToken = await ben.csrf('/');
  await ben.request('/buchungen', { method: 'POST', form: { _csrf: benToken, type: 'expense', category_id: await expenseCategory(repos), date: '2026-02-06', amount: '7', description: 'Milch', account_id: joint } });
  assert.match((await anna.request(`/konten/${joint}`)).html, /class="row-expense by-other">\s*<td>06\.02\.2026/);
});

test('Zurück, woher man kam: nach Speichern, Löschen und Abbrechen', async (t) => {
  const { base, repos } = await start(t);
  const c = client(base);
  await c.request('/registrieren', { method: 'POST', form: { username: 'anna', password: 'geheim123', passwordRepeat: 'geheim123' } });
  const userId = (await repos.users.findAll())[0].id;
  const token = await c.csrf('/');
  const giro = (await c.request('/konten', { method: 'POST', form: { _csrf: token, name: 'Giro', type: 'giro', opening_balance: '0', opening_date: '2026-01-01', owner_ids: userId } })).location.split('/').pop();
  const get = (path, referer) => fetch(base + path, { headers: { cookie: c.cookie(), ...(referer ? { referer } : {}) } }).then((r) => r.text());
  // Feld „back“ des Formulars (direkt nach dem CSRF-Feld) – nicht das des Hell/Dunkel-Knopfs in der Navigation
  const backField = (html) => /name="_csrf" value="[^"]*">\s*<input type="hidden" name="back" value="([^"]*)"/.exec(html)?.[1].replace(/&amp;/g, '&');

  // Formular aus der Buchungsliste geöffnet → merkt sich die Liste samt Filter
  let html = await get('/buchungen/neu?typ=ausgabe', `${base}/buchungen?monat=2026-02&art=expense`);
  assert.equal(backField(html), '/buchungen?monat=2026-02&art=expense');
  assert.match(html, /href="\/buchungen\?monat=2026-02&amp;art=expense" role="button" class="secondary outline">Abbrechen/);
  let res = await c.request('/buchungen', { method: 'POST', form: { _csrf: token, type: 'expense', category_id: await expenseCategory(repos), date: '2026-02-03', amount: '5', description: 'Brot', account_id: giro, back: '/buchungen?monat=2026-02&art=expense' } });
  assert.equal(res.location, '/buchungen?monat=2026-02&art=expense');

  // „Speichern & weitere“ behält die Herkunft für das nächste Formular
  res = await c.request('/buchungen', { method: 'POST', form: { _csrf: token, type: 'expense', category_id: await expenseCategory(repos), date: '2026-02-04', amount: '6', description: 'Milch', account_id: giro, weitere: '1', back: '/' } });
  assert.equal(res.location, '/buchungen/neu?typ=ausgabe&zurueck=%2F');
  assert.equal(backField(await get(res.location)), '/');

  // Bearbeiten aus der Übersicht, dann löschen → zurück in die Übersicht
  const row = (await repos.transactions.findAll()).find((r) => r.description === 'Brot');
  html = await get(`/buchungen/${row.id}/bearbeiten`, `${base}/`);
  assert.equal(backField(html), '/');
  res = await c.request(`/buchungen/${row.id}/loeschen`, { method: 'POST', form: { _csrf: token, back: '/' } });
  assert.equal(res.location, '/');

  // Ohne Herkunft: wie bisher in die Kontoansicht; fremde Ziele werden ignoriert
  const milk = (await repos.transactions.findAll()).find((r) => r.description === 'Milch');
  res = await c.request(`/buchungen/${milk.id}/loeschen`, { method: 'POST', form: { _csrf: token, back: '//evil.example/x' } });
  assert.equal(res.location, `/konten/${giro}`);
  assert.equal(backField(await get('/buchungen/neu?typ=ausgabe', 'https://evil.example/konten')), undefined);
  // Nie zurück auf ein Formular
  assert.equal(backField(await get('/buchungen/neu?typ=ausgabe', `${base}/konten/neu`)), undefined);

  // Aktion auf einer Seite (Pausieren in der gefilterten Liste) → zurück auf genau diese Seite
  await c.request('/buchungen', { method: 'POST', form: { _csrf: token, type: 'expense', category_id: await expenseCategory(repos), date: '2026-02-01', amount: '9', description: 'Abo', account_id: giro, recurring: '1', interval_count: '1', interval_unit: 'month' } });
  const rec = (await repos.recurring.findAll())[0];
  const paused = await fetch(`${base}/wiederkehrend/${rec.id}/aktiv`, {
    method: 'POST', redirect: 'manual',
    headers: { cookie: c.cookie(), referer: `${base}/wiederkehrend?art=expense`, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _csrf: token, active: 'false' }).toString(),
  });
  assert.equal(paused.headers.get('location'), '/wiederkehrend?art=expense');
});

test('Kategorie-Filter umfasst Unterkategorien und Positionen; Kategorienseite als Baum', async (t) => {
  const { base, repos } = await start(t);
  const c = client(base);
  await c.request('/registrieren', { method: 'POST', form: { username: 'anna', password: 'geheim123', passwordRepeat: 'geheim123' } });
  const userId = (await repos.users.findAll())[0].id;
  const token = await c.csrf('/');
  const giro = (await c.request('/konten', { method: 'POST', form: { _csrf: token, name: 'Giro', type: 'giro', opening_balance: '0', opening_date: '2026-01-01', owner_ids: userId } })).location.split('/').pop();
  const mobility = await expenseCategory(repos, 'Mobilität');
  const food = await expenseCategory(repos, 'Lebensmittel');
  await c.request('/kategorien', { method: 'POST', form: { _csrf: token, name: 'Tanken', parent_id: mobility } });
  const fuel = (await repos.categories.findAll()).find((x) => x.name === 'Tanken').id;
  const page = (await c.request('/kategorien')).html;
  assert.match(page, /class="depth-1">\s*Tanken/);

  const post = (form) => c.request('/buchungen', { method: 'POST', form: new URLSearchParams([['_csrf', token], ['type', 'expense'], ['date', '2026-02-03'], ['account_id', giro], ...form]) });
  await post([['description', 'Tankstelle'], ['merchant', 'Aral'], ['item_name', 'Super'], ['item_qty', '1'], ['item_price', '50'], ['item_category', fuel],
    ['item_name', 'Brötchen'], ['item_qty', '1'], ['item_price', '2'], ['item_category', food]]);
  await post([['description', 'Supermarkt'], ['merchant', 'Edeka'], ['item_name', 'Milch'], ['item_qty', '1'], ['item_price', '1'], ['item_category', food]]);

  const byMobility = (await c.request(`/buchungen?monat=2026-02&kategorie=${mobility}`)).html;
  assert.match(byMobility, /Tankstelle/);
  assert.doesNotMatch(byMobility, /Supermarkt/);
  const byFood = (await c.request(`/buchungen?monat=2026-02&kategorie=${food}`)).html;
  assert.match(byFood, /Tankstelle/); // über die Position „Brötchen“
  assert.match(byFood, /Supermarkt/);
  assert.match(byFood, /Mobilität › Tanken · Lebensmittel/);
  assert.match((await c.request('/monat/2026/2')).html, /class="cat-node"/);
});
