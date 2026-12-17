'use strict';

const { INTERVAL_UNITS, nextOccurrenceAfter } = require('../utils/dates');
const { nextBankDay } = require('../utils/bankdays');
const { describeInterval } = require('./recurring');
const { multi, allows } = require('../utils/filters');

/**
 * Übersicht der regelmäßigen Buchungen (Spec F-35, Kap. 6.7): Einordnung aus Sicht
 * des Nutzers, Umrechnung auf einen Monat, Filter, Sortierung und Summen.
 */

/** Durchschnittliche Anzahl Termine pro Monat bei „jede(n) <Einheit>“. */
const PER_MONTH = { day: 365.25 / 12, week: 365.25 / 7 / 12, month: 1, year: 1 / 12 };
/** Ungefähre Länge eines Turnus in Tagen – nur zum Sortieren. */
const DAYS = { day: 1, week: 7, month: 30.44, year: 365.25 };

const KINDS = ['income', 'expense', 'transfer', 'sparen'];
const STATUSES = ['laufend', 'pausiert', 'beendet'];
const SORT_KEYS = ['beschreibung', 'konto', 'turnus', 'naechster', 'betrag', 'monat'];

/** Betrag umgerechnet auf einen Durchschnittsmonat (in Cent, gerundet). */
function monthlyCents(rec) {
  const count = rec.interval_count || 1;
  return Math.round((rec.amount_cents * (PER_MONTH[rec.interval_unit] ?? 0)) / count);
}

/**
 * Art aus Sicht des Nutzers (wie bei Buchungen, Spec 6.2): Ein Transfer, dessen
 * Gegenseite der Nutzer nicht sieht, ist für ihn eine Einnahme bzw. Ausgabe.
 */
function kindFor(ctx, rec) {
  if (rec.type !== 'transfer') return rec.type;
  const fromVisible = ctx.accountIds.has(rec.account_id);
  const toVisible = rec.to_asset_id ? ctx.assetIds.has(rec.to_asset_id) : ctx.accountIds.has(rec.to_account_id);
  if (fromVisible && toVisible) return 'transfer';
  return fromVisible ? 'expense' : 'income';
}

/**
 * Wohin ein eigener Transfer spart: 'asset' (Einzahlung in eine Anlage), 'savings'
 * (auf ein Sparkonto, negativ bei Entnahme vom Sparkonto) oder null (reine Umbuchung).
 */
function savingsOf(ctx, rec, kind) {
  if (kind !== 'transfer') return null;
  if (rec.to_asset_id) return { into: 'asset', sign: 1 };
  const isSavings = (id) => ctx.accountsById.get(id)?.type === 'savings';
  const from = isSavings(rec.account_id);
  const to = isSavings(rec.to_account_id);
  if (to && !from) return { into: 'savings', sign: 1 };
  if (from && !to) return { into: 'savings', sign: -1 };
  return null;
}

/** Nächster planmäßiger Termin und der Tag, an dem er gebucht wird (nächster Banktag, Spec 6.9). */
function nextDates(rec, status) {
  if (status !== 'laufend') return { next: null, next_planned: null };
  const planned = nextOccurrenceAfter(rec, rec.last_generated_date);
  return { next: nextBankDay(planned), next_planned: planned };
}

function statusOf(rec) {
  if (!rec.active) return 'pausiert';
  return nextOccurrenceAfter(rec, rec.last_generated_date) ? 'laufend' : 'beendet';
}

/** Kategorien einer Vorlage als Text: Ausgaben über ihre Positionen (F-28a). */
function categoryText(ctx, rec, kind) {
  if (rec.type === 'transfer') return kind !== 'transfer' ? 'Übertrag' : '';
  const ids = rec.type === 'expense' && rec.items?.length ? rec.items.map((i) => i.category_id) : [rec.category_id];
  const labels = [...new Set(ids.filter(Boolean).map((id) => ctx.categoryPath(id)))];
  return labels.join(' · ');
}

/** Eine Vorlage mit allen Angaben für Tabelle, Filter und Summen. */
function describe(ctx, rec) {
  const from = ctx.accountsById.get(rec.account_id)?.name ?? '?';
  let target = '';
  if (rec.to_account_id) target = ctx.accountsById.get(rec.to_account_id)?.name ?? '?';
  if (rec.to_asset_id) target = ctx.assetsById.get(rec.to_asset_id)?.name ?? '?';
  const kind = kindFor(ctx, rec);
  const status = statusOf(rec);
  const sign = kind === 'expense' ? -1 : 1;
  const saving = savingsOf(ctx, rec, kind);
  return {
    ...rec,
    kind,
    // Violett für alles, was gespart wird (Anlagen und Sparkonten)
    kindClass: saving && saving.sign > 0 ? 'asset' : kind,
    route: rec.type === 'transfer' ? `${from} → ${target}` : from,
    category: categoryText(ctx, rec, kind),
    rhythm: describeInterval(rec),
    status,
    ...nextDates(rec, status),
    creator: ctx.showCreator?.(rec) ? ctx.createdBy(rec) : null,
    by_other: Boolean(ctx.byOther?.(rec) || (rec.to_account_id && ctx.byOther?.({ ...rec, account_id: rec.to_account_id }))),
    signed_cents: sign * rec.amount_cents,
    monthly_cents: sign * monthlyCents(rec),
    saves_into: saving?.into ?? null,
    saved_monthly_cents: saving ? saving.sign * monthlyCents(rec) : 0,
  };
}

/** Filter aus der Adresszeile lesen (jeweils Mehrfachauswahl); Unbekanntes wird ignoriert. */
function readFilters(query) {
  return {
    konto: multi(query.konto),
    turnus: multi(query.turnus, INTERVAL_UNITS),
    art: multi(query.art, KINDS),
    status: multi(query.status, STATUSES),
    sort: SORT_KEYS.includes(query.sort) ? query.sort : 'beschreibung',
    dir: query.dir === 'desc' ? 'desc' : 'asc',
  };
}

const FILTER_KEYS = ['konto', 'turnus', 'art', 'status'];

/** Innerhalb eines Filters gilt „oder“, zwischen den Filtern „und“. */
function matches(row, f) {
  if (f.konto.length && ![row.account_id, row.to_account_id, row.to_asset_id].some((id) => f.konto.includes(id))) return false;
  if (!allows(f.turnus, row.interval_unit)) return false;
  if (f.art.length && !f.art.includes(row.kind) && !(f.art.includes('sparen') && row.saves_into)) return false;
  if (!allows(f.status, row.status)) return false;
  return true;
}

const collator = new Intl.Collator('de');
const COMPARE = {
  beschreibung: (a, b) => collator.compare(a.description, b.description),
  konto: (a, b) => collator.compare(a.route, b.route),
  turnus: (a, b) => (DAYS[a.interval_unit] * (a.interval_count || 1)) - (DAYS[b.interval_unit] * (b.interval_count || 1))
    || (a.month_of_year ?? 0) - (b.month_of_year ?? 0) || (a.day_of_month ?? 0) - (b.day_of_month ?? 0),
  // Ohne nächsten Termin (pausiert, beendet) immer ans Ende – unabhängig von der Richtung.
  naechster: (a, b) => (a.next ?? '').localeCompare(b.next ?? ''),
  betrag: (a, b) => Math.abs(a.amount_cents) - Math.abs(b.amount_cents),
  monat: (a, b) => Math.abs(a.monthly_cents) - Math.abs(b.monthly_cents),
};

function sortRows(rows, { sort, dir }) {
  const factor = dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    if (sort === 'naechster' && !a.next !== !b.next) return a.next ? -1 : 1;
    return factor * COMPARE[sort](a, b) || COMPARE.beschreibung(a, b);
  });
}

/** Summen pro Monat über alle laufenden Einträge der (gefilterten) Liste. */
function summarize(rows) {
  const running = rows.filter((r) => r.status === 'laufend');
  const sum = (list) => list.reduce((s, r) => s + r.monthly_cents, 0);
  const income = sum(running.filter((r) => r.kind === 'income'));
  const expense = sum(running.filter((r) => r.kind === 'expense'));
  const saved = (into) => running.filter((r) => r.saves_into === into).reduce((s, r) => s + r.saved_monthly_cents, 0);
  const toSavings = saved('savings');
  const toAssets = saved('asset');
  return {
    running: running.length,
    income,
    expense,
    // Gespartes (Sparkonten, Anlagen) ist nicht zum Ausgeben gedacht – es mindert den Saldo.
    // Umbuchungen zwischen anderen eigenen Konten ändern ihn nicht.
    net: income + expense - toSavings - toAssets,
    saved: toSavings + toAssets,
    toSavings,
    toAssets,
  };
}

/**
 * Komplette Übersicht: alle Vorlagen beschreiben, filtern, sortieren und summieren.
 * `options` enthält Konten und Anlagen, die in der Liste vorkommen (für den Kontofilter).
 */
function buildOverview(ctx, templates, query = {}) {
  const filters = readFilters(query);
  const all = templates.map((rec) => describe(ctx, rec));
  const rows = sortRows(all.filter((r) => matches(r, filters)), filters);
  const used = new Set(all.flatMap((r) => [r.account_id, r.to_account_id, r.to_asset_id]).filter(Boolean));
  const byName = (a, b) => collator.compare(a.name, b.name);
  return {
    filters,
    rows,
    total: all.length,
    summary: summarize(rows),
    options: {
      accounts: ctx.accounts.filter((a) => used.has(a.id)).sort(byName),
      assets: ctx.assets.filter((a) => used.has(a.id)).sort(byName),
    },
  };
}

module.exports = { FILTER_KEYS, buildOverview, describe, monthlyCents, kindFor, readFilters, sortRows, summarize, SORT_KEYS };
