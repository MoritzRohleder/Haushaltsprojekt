'use strict';

const { randomUUID } = require('node:crypto');
const v = require('../utils/validate');
const { ValidationError } = require('../utils/errors');
const { isOwner, getVisibleTransaction, canUseCategory, visibleCategories } = require('./visibility');
const purchase = require('./purchase');
const tree = require('./categoryTree');
const { articleSuggestions } = require('./articleMemory');

/**
 * Buchungen anlegen, ändern, löschen (Spec 5.2 „Buchung“).
 *
 * `userId` ist der handelnde Nutzer. Für automatisch erzeugte Buchungen
 * (wiederkehrend) wird `{ system: true }` übergeben: Dann wird die
 * Sichtbarkeit nicht geprüft, alle anderen Regeln aber schon.
 */

async function loadAccount(repos, id, actor, errors, label = 'Konto', { allowArchived = false } = {}) {
  const account = id ? await repos.accounts.findById(id) : null;
  if (!account || (!actor.system && !isOwner(account, actor.userId))) {
    errors.push(`${label} ist ungültig.`);
    return null;
  }
  if (account.archived && !allowArchived) errors.push(`${label} „${account.name}“ ist archiviert.`);
  return account;
}

async function loadAsset(repos, id, actor, errors, label = 'Anlage') {
  const asset = id ? await repos.assets.findById(id) : null;
  if (!asset || (!actor.system && !isOwner(asset, actor.userId))) {
    errors.push(`${label} ist ungültig.`);
    return null;
  }
  if (asset.archived) errors.push(`${label} „${asset.name}“ ist archiviert.`);
  return asset;
}

function checkOpeningDate(account, date, errors) {
  if (account && date && date < account.opening_date) {
    errors.push(`Das Datum liegt vor dem Stichtag des Kontos „${account.name}“.`);
  }
}

/**
 * Kategorie prüfen; gibt die Kategorie zurück (oder null, wenn keine gewählt ist).
 * `keepId`: die bisherige Kategorie einer Buchung bleibt beim Bearbeiten immer erlaubt
 * (z. B. wenn der Mitinhaber, dem sie gehört, nicht mehr Inhaber ist).
 */
async function checkCategory(repos, categoryId, kind, actor, errors, { keepId = null } = {}) {
  if (!categoryId) return null;
  const category = await repos.categories.findById(categoryId);
  const visible = category && (actor.system || categoryId === keepId || await canUseCategory(repos, actor.userId, category));
  if (!visible || category.kind !== kind) {
    errors.push('Kategorie ist ungültig.');
    return null;
  }
  return category;
}

/**
 * Ausgaben-Kategorien, die verwendet werden dürfen (Map id → Kategorie): sichtbare,
 * nicht archivierte (auch für sich ausgeblendete) – plus `keepIds`, die bisherigen einer
 * Buchung, die beim Bearbeiten immer gültig bleiben. Automatik darf alle.
 */
async function expenseCategories(repos, actor, keepIds = []) {
  const all = await repos.categories.findAll({ kind: 'expense' });
  if (actor.system) return new Map(all.map((c) => [c.id, c]));
  const usable = await visibleCategories(repos, actor.userId, { kind: 'expense', includeHidden: true });
  const map = new Map(usable.map((c) => [c.id, c]));
  for (const c of all) if (keepIds.includes(c.id)) map.set(c.id, c);
  return map;
}

/**
 * Positionen und Einkaufsdetails einer Ausgabe (F-28, F-28a): Jede Position hat eine
 * Kategorie, der Betrag der Ausgabe ist die Summe der Positionen. Eine einzelne
 * Position ohne Namen heißt wie die Beschreibung. Das Geschäft ist Pflicht, sobald eine
 * Position eine „Einkauf“-Kategorie (auch geerbt) hat. Dazu ein neu hochgeladener
 * Kassenzettel (input.receiptUpload).
 */
async function readExpense(repos, input, actor, errors, { description = '', keepIds = [] } = {}) {
  const categories = await expenseCategories(repos, actor, keepIds);
  const memory = actor.system ? null : await articleSuggestions(repos, actor.userId, new Set(categories.keys()));
  // Kurzform ohne Positionen (Betrag + Kategorie, z. B. aus älteren Vorlagen): eine Position
  const hasRows = purchase.asList(input.item_name).concat(purchase.asList(input.item_price)).some((x) => String(x).trim());
  const source = hasRows || input.amount === undefined ? input : {
    item_name: [description], item_qty: ['1'], item_price: [input.amount], item_category: [input.category_id || ''],
  };
  const items = purchase.readItems(source, errors, { categories, suggest: memory?.suggest });
  if (!items.length) errors.push('Bitte mindestens eine Position mit Kategorie und Preis angeben.');
  if (items.length === 1 && !items[0].name) items[0].name = description;
  if (items.length > 1 && items.some((i) => !i.name)) errors.push('Bei mehreren Positionen braucht jede einen Namen.');
  const total = purchase.itemsTotal(items);
  if (items.length && total <= 0) errors.push('Die Summe der Positionen muss größer als 0 sein.');

  const byId = new Map((await repos.categories.findAll()).map((c) => [c.id, c]));
  const shopping = items.map((i) => byId.get(i.category_id)).find((c) => c && tree.isShopping(byId, c.id)) || null;
  return {
    merchant: purchase.readMerchant(input, shopping, actor, errors),
    items,
    total,
    upload: purchase.readReceipt(input.receiptUpload, errors),
  };
}

/** Kassenzettel speichern; gibt die Angaben für das Feld `receipt` zurück. */
async function storeReceipt(repos, upload) {
  const file = await repos.files.save(upload.buffer, upload.type.ext);
  return { file, mime: upload.type.mime, original_name: upload.original_name, size: upload.size };
}

/** Gemeinsame Felder; bei Ausgaben kommt der Betrag aus den Positionen (`amount: false`). */
function commonFields(input, errors, { amount = true } = {}) {
  return {
    date: v.date(input.date, 'Datum', errors),
    amount: amount ? v.positiveAmount(input.amount, 'Betrag', errors) : null,
    description: v.text(input.description, { label: 'Beschreibung', required: true, max: 120 }, errors),
    note: v.text(input.note, { label: 'Notiz', max: 500 }, errors),
  };
}

/** Einnahme oder Ausgabe prüfen; gibt die zu speichernde Zeile zurück. */
async function prepareBooking(repos, actor, input) {
  const errors = [];
  const type = v.oneOf(input.type, ['income', 'expense'], 'Buchungsart', errors);
  const f = commonFields(input, errors, { amount: type !== 'expense' });
  const account = await loadAccount(repos, input.account_id, actor, errors);
  // Einnahmen haben eine Kategorie, Ausgaben je Position (F-28a)
  const category = type === 'income' ? await checkCategory(repos, input.category_id, type, actor, errors) : null;
  checkOpeningDate(account, f.date, errors);
  const p = type === 'expense' ? await readExpense(repos, input, actor, errors, { description: f.description }) : null;
  if (p) f.amount = p.total;
  if (errors.length) throw new ValidationError(errors);

  const row = {
    account_id: account.id,
    type,
    date: f.date,
    amount_cents: type === 'income' ? f.amount : -f.amount,
    category_id: category?.id ?? null,
    description: f.description,
    note: f.note,
    recurring_id: input.recurring_id || null,
    // Planmäßiger Termin der regelmäßigen Buchung (kann vom Buchungstag abweichen, Spec 6.9)
    recurring_date: input.recurring_id ? input.recurring_date || input.date : null,
    created_by: actor.userId,
  };
  if (p) Object.assign(row, { merchant: p.merchant, items: p.items, receipt: null });
  // Upload nicht mitspeichern – createBooking legt die Datei ab.
  Object.defineProperty(row, 'receiptUpload', { value: p?.upload ?? null, enumerable: false });
  return row;
}

/** Einnahme oder Ausgabe anlegen (inkl. Kassenzettel). */
async function createBooking(repos, actor, input) {
  const row = await prepareBooking(repos, actor, input);
  if (!row.receiptUpload) return repos.transactions.insert(row);
  const receipt = await storeReceipt(repos, row.receiptUpload);
  try {
    return await repos.transactions.insert({ ...row, receipt });
  } catch (err) {
    await repos.files.remove(receipt.file);
    throw err;
  }
}

/** "account:<id>" bzw. "asset:<id>" aus dem Formular zerlegen. */
function parseEndpoint(value) {
  const [kind, id] = String(value || '').split(':');
  return (kind === 'account' || kind === 'asset') && id ? { kind, id } : null;
}

/**
 * Transfer prüfen (Spec 8.3); gibt die zu speichernden Zeilen zurück.
 * Konto → Konto: zwei Buchungen mit gemeinsamer transfer_id.
 * Konto ↔ Anlage: eine Buchung auf dem Konto mit counter_asset_id.
 */
async function prepareTransfer(repos, actor, input) {
  const errors = [];
  const f = commonFields(input, errors);
  const from = parseEndpoint(input.from);
  const to = parseEndpoint(input.to);

  if (!from) errors.push('„Von“ ist ungültig.');
  if (!to) errors.push('„Nach“ ist ungültig.');
  if (from && to) {
    if (from.kind === 'asset' && to.kind === 'asset') errors.push('Mindestens eine Seite muss ein Konto sein.');
    if (from.kind === to.kind && from.id === to.id) errors.push('„Von“ und „Nach“ müssen verschieden sein.');
  }
  if (errors.length) throw new ValidationError(errors);

  const load = (ep, label) => (ep.kind === 'account'
    ? loadAccount(repos, ep.id, actor, errors, label)
    : loadAsset(repos, ep.id, actor, errors, label));
  const source = await load(from, '„Von“');
  const target = await load(to, '„Nach“');
  if (from.kind === 'account') checkOpeningDate(source, f.date, errors);
  if (to.kind === 'account') checkOpeningDate(target, f.date, errors);
  if (errors.length) throw new ValidationError(errors);

  const base = {
    type: 'transfer',
    date: f.date,
    category_id: null,
    description: f.description,
    note: f.note,
    recurring_id: input.recurring_id || null,
    // Planmäßiger Termin der regelmäßigen Buchung (kann vom Buchungstag abweichen, Spec 6.9)
    recurring_date: input.recurring_id ? input.recurring_date || input.date : null,
    created_by: actor.userId,
  };

  if (from.kind === 'account' && to.kind === 'account') {
    const transfer_id = randomUUID();
    return [
      { ...base, account_id: source.id, amount_cents: -f.amount, counter_account_id: target.id, transfer_id },
      { ...base, account_id: target.id, amount_cents: f.amount, counter_account_id: source.id, transfer_id },
    ];
  }
  if (from.kind === 'account') { // Einzahlung in Anlage
    return [{ ...base, account_id: source.id, amount_cents: -f.amount, counter_asset_id: target.id }];
  }
  return [{ ...base, account_id: target.id, amount_cents: f.amount, counter_asset_id: source.id }]; // Auszahlung
}

/** Transfer anlegen; gibt die erste (bei Paaren die abgehende) Buchung zurück. */
async function createTransfer(repos, actor, input) {
  const rows = await prepareTransfer(repos, actor, input);
  return repos.transaction(async () => {
    const saved = [];
    for (const row of rows) saved.push(await repos.transactions.insert(row));
    return saved[0];
  });
}

/** Alle Zeilen, die zu einer Buchung gehören (bei Transfers beide Hälften). */
async function relatedRows(repos, row) {
  if (row.transfer_id) return repos.transactions.findAll({ transfer_id: row.transfer_id });
  return [row];
}

/**
 * Buchung ändern. Bei Transfers sind Datum, Betrag, Beschreibung und Notiz
 * änderbar (immer für beide Hälften); für andere Konten neu anlegen.
 */
async function updateTransaction(repos, userId, id, input) {
  const row = await getVisibleTransaction(repos, userId, id);
  const actor = { userId };
  const errors = [];
  const f = commonFields(input, errors, { amount: row.type !== 'expense' });

  if (row.type === 'transfer') {
    const rows = await relatedRows(repos, row);
    for (const r of rows) {
      checkOpeningDate(await repos.accounts.findById(r.account_id), f.date, errors);
    }
    if (errors.length) throw new ValidationError(errors);
    return repos.transaction(async () => {
      for (const r of rows) {
        await repos.transactions.update(r.id, {
          date: f.date,
          amount_cents: Math.sign(r.amount_cents) * f.amount,
          description: f.description,
          note: f.note,
          ...(r.recurring_id ? { recurring_changed: true } : {}),
        });
      }
      return repos.transactions.findById(row.id);
    });
  }

  // Bestehende Buchungen auf einem archivierten Konto bleiben korrigierbar.
  const account = await loadAccount(repos, input.account_id, actor, errors, 'Konto', {
    allowArchived: input.account_id === row.account_id,
  });
  const category = row.type === 'income'
    ? await checkCategory(repos, input.category_id, row.type, actor, errors, { keepId: row.category_id })
    : null;
  checkOpeningDate(account, f.date, errors);
  const keepIds = [row.category_id, ...(row.items || []).map((i) => i.category_id)].filter(Boolean);
  const p = row.type === 'expense' ? await readExpense(repos, input, actor, errors, { description: f.description, keepIds }) : null;
  if (p) f.amount = p.total;
  if (errors.length) throw new ValidationError(errors);

  // Einzeln geänderte Termine einer regelmäßigen Buchung bleiben bei späteren Korrekturen der Vorlage unangetastet
  const changes = row.recurring_id ? { recurring_changed: true } : {};
  const oldFile = row.receipt?.file || null;
  let newFile = null;
  if (p) {
    changes.merchant = p.merchant;
    changes.items = p.items;
    if (p.upload) {
      changes.receipt = await storeReceipt(repos, p.upload);
      newFile = changes.receipt.file;
    } else if (input.remove_receipt) {
      changes.receipt = null;
    }
  }
  let updated;
  try {
    updated = await saveBooking(repos, row, account, category, f, changes);
  } catch (err) {
    if (newFile) await repos.files.remove(newFile);
    throw err;
  }
  // Ersetzten oder entfernten Kassenzettel erst nach erfolgreichem Speichern löschen.
  if (oldFile && 'receipt' in changes) await repos.files.remove(oldFile);
  return updated;
}

function saveBooking(repos, row, account, category, f, changes) {
  return repos.transactions.update(row.id, {
    ...changes,
    account_id: account.id,
    date: f.date,
    amount_cents: row.type === 'income' ? f.amount : -f.amount,
    category_id: category?.id ?? null,
    description: f.description,
    note: f.note,
  });
}

/** Buchung löschen; bei Transfers immer beide Hälften (S-06). Kassenzettel werden mit gelöscht. */
async function deleteTransaction(repos, userId, id) {
  const row = await getVisibleTransaction(repos, userId, id);
  const rows = await relatedRows(repos, row);
  await repos.transaction(async () => {
    for (const r of rows) await repos.transactions.remove(r.id);
  });
  for (const r of rows) if (r.receipt?.file) await repos.files.remove(r.receipt.file);
}

module.exports = {
  readExpense, prepareBooking, prepareTransfer, createBooking, createTransfer, updateTransaction, deleteTransaction, parseEndpoint,
};
