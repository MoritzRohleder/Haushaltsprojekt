'use strict';

const v = require('../utils/validate');
const { ValidationError, NotFoundError } = require('../utils/errors');
const { canUseCategory } = require('./visibility');
const tree = require('./categoryTree');

const KINDS = { income: 'Einnahme', expense: 'Ausgabe' };

/** Nur eigene Kategorien sind in der Oberfläche änderbar; Standard-Kategorien nur in der JSON-Datei. */
async function getOwnCategory(repos, userId, id) {
  const category = id ? await repos.categories.findById(id) : null;
  if (!category || category.owner_id !== userId) throw new NotFoundError('Kategorie nicht gefunden');
  return category;
}

/**
 * Oberkategorie prüfen (F-13b): muss für den Nutzer verwendbar sein. Die Art (Einnahme/Ausgabe)
 * ergibt sich aus der Oberkategorie. `self` verhindert Kreise beim Verschieben.
 */
async function readParent(repos, userId, parentId, errors, self = null) {
  if (!parentId) return null;
  const parent = await repos.categories.findById(parentId);
  if (!parent || !(await canUseCategory(repos, userId, parent))) {
    errors.push('Die Oberkategorie ist ungültig.');
    return null;
  }
  if (self && tree.withDescendants(await repos.categories.findAll(), self.id).has(parent.id)) {
    errors.push('Eine Kategorie kann nicht unter sich selbst oder einer ihrer Unterkategorien stehen.');
    return null;
  }
  return parent;
}

async function createCategory(repos, userId, input) {
  const errors = [];
  const name = v.text(input.name, { label: 'Name', required: true, max: 60 }, errors);
  const parent = await readParent(repos, userId, input.parent_id, errors);
  const kind = parent ? parent.kind : v.oneOf(input.kind, Object.keys(KINDS), 'Art', errors);
  if (errors.length) throw new ValidationError(errors);
  return repos.categories.insert({
    name, kind, parent_id: parent?.id ?? null, owner_id: userId, archived: false,
    merchant_required: kind === 'expense' && Boolean(input.shopping),
  });
}

/**
 * „Einkauf“ ein-/ausschalten: Bei solchen Ausgaben-Kategorien ist das Geschäft Pflicht.
 * Geht bei eigenen und bei Standard-Kategorien (dort gilt es für alle Nutzer).
 */
async function setMerchantRequired(repos, userId, id, required) {
  const category = id ? await repos.categories.findById(id) : null;
  const allowed = category && (category.owner_id === null || category.owner_id === userId);
  if (!allowed) throw new NotFoundError('Kategorie nicht gefunden');
  if (category.kind !== 'expense') throw new ValidationError('Nur Ausgaben-Kategorien können als Einkauf markiert werden.');
  return repos.categories.update(category.id, { merchant_required: Boolean(required) });
}

/** Eigene Kategorie umbenennen und/oder unter eine andere Oberkategorie (derselben Art) verschieben. */
async function renameCategory(repos, userId, id, input) {
  const category = await getOwnCategory(repos, userId, id);
  const errors = [];
  const name = v.text(input.name, { label: 'Name', required: true, max: 60 }, errors);
  const changes = { name };
  if (input.parent_id !== undefined) {
    const parent = await readParent(repos, userId, input.parent_id, errors, category);
    if (parent && parent.kind !== category.kind) errors.push('Die Oberkategorie muss dieselbe Art haben (Einnahme bzw. Ausgabe).');
    changes.parent_id = parent?.id ?? null;
  }
  if (errors.length) throw new ValidationError(errors);
  return repos.categories.update(category.id, changes);
}

async function setArchived(repos, userId, id, archived) {
  const category = await getOwnCategory(repos, userId, id);
  return repos.categories.update(category.id, { archived });
}

async function deleteCategory(repos, userId, id) {
  const category = await getOwnCategory(repos, userId, id);
  if ((await repos.categories.findAll({ parent_id: category.id })).length) {
    throw new ValidationError('Die Kategorie hat Unterkategorien und kann nicht gelöscht werden.');
  }
  if (await isUsed(repos, category.id)) throw new ValidationError('Die Kategorie wird verwendet und kann nur archiviert werden.');
  await repos.categories.remove(category.id);
}

/** Wird die Kategorie von einer Buchung, Position oder Vorlage verwendet? */
async function isUsed(repos, categoryId) {
  const uses = (row) => row.category_id === categoryId || (row.items || []).some((i) => i.category_id === categoryId);
  return (await repos.transactions.findAll()).some(uses) || (await repos.recurring.findAll()).some(uses);
}

module.exports = { KINDS, createCategory, renameCategory, setArchived, deleteCategory, setMerchantRequired };
