'use strict';

const v = require('../utils/validate');
const { centsToInput } = require('../utils/money');
const { ValidationError, NotFoundError } = require('../utils/errors');
const {
  INTERVAL_UNITS, occurrence, nextOccurrenceAfter, addDays, parts, daysInMonth, isValidDate, formatDate, today: todayIso,
} = require('../utils/dates');
const {
  prepareBooking, prepareTransfer, createBooking, createTransfer, parseEndpoint, readExpense,
} = require('./transactions');
const { visibleAccounts, isOwner } = require('./visibility');
const { nextBankDay } = require('../utils/bankdays');

/** Wiederkehrende Buchungen (Spec 5.2, 8.4). */

const UNIT_LABELS = {
  day: ['Tag', 'Tage'], week: ['Woche', 'Wochen'], month: ['Monat', 'Monate'], year: ['Jahr', 'Jahre'],
};

const EVERY = { day: 'jeden Tag', week: 'jede Woche', month: 'jeden Monat', year: 'jedes Jahr' };
const pad = (n) => String(n).padStart(2, '0');

/** Rhythmus als Text, z. B. „jeden Monat am 20.“ oder „alle 4 Jahre am 01.10.“. */
function describeInterval(rec) {
  const { interval_count: count, interval_unit: unit } = rec;
  const base = count === 1 ? EVERY[unit] : `alle ${count} ${UNIT_LABELS[unit][1]}`;
  const start = rec.start_date ? parts(rec.start_date) : null;
  if (unit === 'month') return `${base} am ${rec.day_of_month || start?.day}.`;
  if (unit === 'year') {
    return `${base} am ${pad(rec.day_of_month || start?.day)}.${pad(rec.month_of_year || start?.month)}.`;
  }
  return base;
}

const MAX_ITERATIONS = 100000;

function readInt(value, min, max) {
  const text = String(value ?? '').trim();
  if (!/^\d{1,4}$/.test(text)) return null;
  const n = Number(text);
  return n >= min && n <= max ? n : null;
}

/**
 * Rhythmus aus dem Formular lesen. Ohne Angabe von Tag/Monat gelten Tag und
 * Monat von `fallbackDate` (dem Startdatum).
 */
function readInterval(input, errors, fallbackDate) {
  const interval_count = readInt(input.interval_count, 1, 999);
  if (interval_count === null) errors.push('Der Rhythmus muss eine ganze Zahl zwischen 1 und 999 sein.');
  const interval_unit = v.oneOf(input.interval_unit, INTERVAL_UNITS, 'Einheit des Rhythmus', errors);
  const end_date = v.date(input.end_date, 'Enddatum', errors, { required: false });
  const fallback = isValidDate(fallbackDate) ? parts(fallbackDate) : null;

  let day_of_month = null;
  let month_of_year = null;
  if (interval_unit === 'month' || interval_unit === 'year') {
    const dayText = String(input.day_of_month ?? '').trim();
    day_of_month = dayText ? readInt(dayText, 1, 31) : fallback?.day ?? null;
    if (day_of_month === null) errors.push('Der Tag muss zwischen 1 und 31 liegen.');
  }
  if (interval_unit === 'year') {
    const monthText = String(input.month_of_year ?? '').trim();
    month_of_year = monthText ? readInt(monthText, 1, 12) : fallback?.month ?? null;
    if (month_of_year === null) errors.push('Der Monat ist ungültig.');
    // 29.02. ist erlaubt (in anderen Jahren der 28.02.), 31.04. nicht.
    else if (day_of_month !== null && day_of_month > daysInMonth(2028, month_of_year)) {
      errors.push(`Den ${day_of_month}.${pad(month_of_year)}. gibt es nicht.`);
    }
  }
  return { interval_count, interval_unit, day_of_month, month_of_year, end_date };
}

/**
 * Prüft die Rhythmus-Angaben aus dem Buchungsformular, bevor irgendetwas gespeichert wird.
 * Gibt null zurück, wenn „regelmäßig“ nicht angehakt ist.
 */
function readRecurringOptions(input) {
  if (!input.recurring) return null;
  const errors = [];
  const interval = readInterval(input, errors, input.date);
  if (interval.end_date && input.date && interval.end_date < input.date) {
    errors.push('Das Enddatum liegt vor dem ersten Termin.');
  }
  if (input.type === 'transfer' && parseEndpoint(input.from)?.kind === 'asset') {
    errors.push('Regelmäßige Auszahlungen aus einer Anlage werden nicht unterstützt.');
  }
  if (input.receiptUpload?.size) {
    errors.push('Ein Kassenzettel gehört zu einer einzelnen Buchung – bei regelmäßigen Buchungen bitte weglassen.');
  }
  if (errors.length) throw new ValidationError(errors);
  return interval;
}

/**
 * Buchung aus dem Formular anlegen – bei „regelmäßig“ mit Vorlage.
 * Die Vorlage bucht sofort alle Termine ab dem Startdatum bis heute (Spec 8.4).
 */
async function createFromForm(repos, userId, input, today = todayIso()) {
  const actor = { userId };
  const interval = readRecurringOptions(input);
  const create = input.type === 'transfer' ? createTransfer : createBooking;

  if (!interval) return { booking: await create(repos, actor, input), recurring: null };

  // Den ersten Termin vollständig prüfen (auch wenn er in der Zukunft liegt).
  const first = input.type === 'transfer'
    ? (await prepareTransfer(repos, actor, input))[0]
    : await prepareBooking(repos, actor, input);
  const to = parseEndpoint(input.to);

  return repos.transaction(async () => {
    const recurring = await repos.recurring.insert({
      type: input.type,
      account_id: input.type === 'transfer' ? parseEndpoint(input.from).id : first.account_id,
      to_account_id: input.type === 'transfer' && to.kind === 'account' ? to.id : null,
      to_asset_id: input.type === 'transfer' && to.kind === 'asset' ? to.id : null,
      amount_cents: Math.abs(first.amount_cents),
      category_id: first.category_id,
      // Ausgaben: Positionen mit Kategorien (F-28a) – jede erzeugte Buchung übernimmt sie
      items: input.type === 'expense' ? templateItems(first.items) : undefined,
      merchant: first.merchant || '',
      description: first.description,
      note: first.note,
      ...interval,
      start_date: first.date,
      active: true,
      last_generated_date: null,
      created_by: userId,
    });
    await generateFor(repos, recurring, today);
    return { booking: null, recurring };
  });
}

/** Positionen einer Vorlage (ohne berechnete Summen). */
const templateItems = (items = []) => items.map(({ name, quantity, unit_price_cents, category_id }) => ({
  name, quantity, unit_price_cents, total_cents: Math.round(quantity * unit_price_cents), category_id,
}));

/** Positionen als Formularfelder (item_name, item_qty, item_price, item_category). */
function itemFields(items) {
  return {
    item_name: items.map((i) => i.name),
    item_qty: items.map((i) => String(i.quantity)),
    item_price: items.map((i) => centsToInput(i.unit_price_cents)),
    item_category: items.map((i) => i.category_id || ''),
  };
}

/**
 * Formularwerte für eine Buchung aus der Vorlage; `planned` ist der planmäßige Termin.
 * Ausgaben-Vorlagen übergeben ihre Positionen; ältere Vorlagen ohne Positionen ihre
 * eine Kategorie und den Betrag (wird zu einer Position).
 */
function toInput(rec, date, planned = date) {
  const base = {
    type: rec.type,
    date,
    recurring_date: planned,
    amount: centsToInput(rec.amount_cents),
    description: rec.description,
    note: rec.note,
    recurring_id: rec.id,
  };
  if (rec.type !== 'transfer') {
    const booking = { ...base, account_id: rec.account_id, category_id: rec.category_id, merchant: rec.merchant || '' };
    return rec.type === 'expense' && rec.items?.length ? { ...booking, ...itemFields(rec.items) } : booking;
  }
  return {
    ...base,
    from: `account:${rec.account_id}`,
    to: rec.to_asset_id ? `asset:${rec.to_asset_id}` : `account:${rec.to_account_id}`,
  };
}

/**
 * Bucht alle fälligen Termine einer Vorlage. Fällt ein Termin nicht auf einen Banktag,
 * wird er am nächsten Banktag gebucht (Spec 6.9) – also erst, wenn dieser erreicht ist.
 * `last_generated_date` merkt sich den planmäßigen Termin, nicht das Buchungsdatum.
 */
async function generateFor(repos, rec, today) {
  if (!rec.active) return 0;
  const actor = { userId: rec.created_by, system: true };
  let created = 0;
  let last = rec.last_generated_date;

  for (let n = 0; n < MAX_ITERATIONS; n++) {
    const date = occurrence(rec, n);
    if (date > today || (rec.end_date && date > rec.end_date)) break;
    if (last && date <= last) continue;
    const bookingDate = nextBankDay(date);
    if (bookingDate > today) break;
    const create = rec.type === 'transfer' ? createTransfer : createBooking;
    try {
      await create(repos, actor, toInput(rec, bookingDate, date));
    } catch (err) {
      if (err instanceof ValidationError) {
        console.warn(`Regelmäßige Buchung „${rec.description}“ (${bookingDate}) übersprungen: ${err.message}`);
        break; // z. B. Konto archiviert – später erneut versuchen
      }
      throw err;
    }
    last = date;
    created++;
  }
  if (last !== rec.last_generated_date) await repos.recurring.update(rec.id, { last_generated_date: last });
  return created;
}

/** Alle aktiven Vorlagen prüfen und fällige Termine buchen (beim Start und täglich). */
async function generateDue(repos, today = todayIso()) {
  let created = 0;
  for (const rec of await repos.recurring.findAll({ active: true })) {
    created += await repos.transaction(() => generateFor(repos, rec, today));
  }
  return created;
}

/** Vorlagen, deren Quell- oder Zielkonto der Nutzer sieht. */
async function listForUser(repos, userId) {
  const ids = new Set((await visibleAccounts(repos, userId)).map((a) => a.id));
  return (await repos.recurring.findAll())
    .filter((r) => ids.has(r.account_id) || ids.has(r.to_account_id))
    .sort((a, b) => a.description.localeCompare(b.description, 'de'));
}

async function getForUser(repos, userId, id) {
  const rec = id ? await repos.recurring.findById(id) : null;
  if (!rec) throw new NotFoundError('Regelmäßige Buchung nicht gefunden');
  const accounts = await Promise.all([rec.account_id, rec.to_account_id].filter(Boolean).map((a) => repos.accounts.findById(a)));
  if (!accounts.some((a) => a && isOwner(a, userId))) throw new NotFoundError('Regelmäßige Buchung nicht gefunden');
  return rec;
}

const RHYTHM_FIELDS = ['interval_count', 'interval_unit', 'day_of_month', 'month_of_year'];

/** Planmäßiger Termin einer erzeugten Buchung: gespeichert oder aus dem Rhythmus erschlossen. */
function plannedDateOf(rule, row) {
  if (row.recurring_date) return row.recurring_date;
  for (let n = 0; n < MAX_ITERATIONS; n++) {
    const date = occurrence(rule, n);
    if (date > row.date) return null;
    if (date === row.date || nextBankDay(date) === row.date) return date;
  }
  return null;
}

/** Planmäßige Termine einer Regel, deren Buchungstag bis `today` erreicht ist (höchstens bis `until`). */
function dueDates(rule, today, until = null) {
  const dates = [];
  for (let n = 0; n < MAX_ITERATIONS; n++) {
    const date = occurrence(rule, n);
    if (date > today || (rule.end_date && date > rule.end_date) || (until && date > until)) break;
    if (nextBankDay(date) > today) break;
    dates.push(date);
  }
  return dates;
}

/**
 * Neues Startdatum rückwirkend anwenden (Spec 8.4, F-34b) – als wäre es von Anfang an
 * eingetragen gewesen: Erzeugte Termine, die es mit dem neuen Start nicht gibt, werden
 * gelöscht; fehlende werden nachgebucht. Einzeln geänderte Buchungen bleiben, ebenso
 * Lücken, die durch bewusst gelöschte Einzelbuchungen entstanden sind.
 */
async function rebuildFromStart(repos, rec, updated, today) {
  // Pausiert: nichts über den bisherigen Stand hinaus nachbuchen
  const until = updated.active ? null : rec.last_generated_date;
  const newDue = updated.active || until ? dueDates(updated, today, until) : [];
  const wanted = new Set(newDue);
  const previouslyDue = new Set(rec.last_generated_date ? dueDates(rec, today, rec.last_generated_date) : []);

  const groups = new Map(); // Transfer-Hälften gemeinsam behandeln
  for (const row of await repos.transactions.findAll({ recurring_id: rec.id })) {
    const key = row.transfer_id || row.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  const covered = new Set();
  let removed = 0;
  for (const rows of groups.values()) {
    const planned = plannedDateOf(rec, rows[0]);
    const changed = rows.some((r) => r.recurring_changed) || planned === null;
    if (changed || wanted.has(planned)) {
      if (planned) covered.add(planned);
      continue;
    }
    for (const r of rows) await repos.transactions.remove(r.id);
    removed++;
  }

  const actor = { userId: rec.created_by, system: true };
  const create = rec.type === 'transfer' ? createTransfer : createBooking;
  let created = 0;
  for (const date of newDue) {
    // Schon vorhanden, oder früher fällig und vom Nutzer bewusst gelöscht
    if (covered.has(date) || previouslyDue.has(date)) continue;
    try {
      await create(repos, actor, toInput(updated, nextBankDay(date), date));
    } catch (err) {
      if (err instanceof ValidationError) {
        throw new ValidationError(`Termin ${formatDate(date)} kann nicht gebucht werden: ${err.errors.join(' ')}`);
      }
      throw err;
    }
    created++;
  }
  return { removed, created, last: newDue.at(-1) ?? null };
}

/**
 * Änderungen gelten nur für künftige Termine (F-34). Ändert sich der Rhythmus,
 * gilt der neue ab dem nächsten Termin nach altem Rhythmus – so entsteht im
 * laufenden Monat keine zweite Buchung.
 * Ein geändertes Startdatum wird dagegen rückwirkend angewendet (F-34b).
 * Das Ergebnis trägt in `rebuild` die Anzahl gelöschter und nachgebuchter Termine.
 */
async function updateRecurring(repos, userId, id, input, today = todayIso()) {
  const rec = await getForUser(repos, userId, id);
  const errors = [];
  const description = v.text(input.description, { label: 'Beschreibung', required: true, max: 120 }, errors);
  const note = v.text(input.note, { label: 'Notiz', max: 500 }, errors);
  // Ausgaben: Positionen mit Kategorien; der Betrag ist ihre Summe (F-28a)
  let amount_cents;
  let merchant = v.text(input.merchant, { label: 'Geschäft', max: 80 }, errors);
  let items;
  if (rec.type === 'expense') {
    const keepIds = [rec.category_id, ...(rec.items || []).map((i) => i.category_id)].filter(Boolean);
    const legacy = rec.items?.length ? {} : { category_id: input.category_id ?? rec.category_id };
    const p = await readExpense(repos, { ...input, ...legacy }, { userId }, errors, { description, keepIds });
    items = templateItems(p.items);
    amount_cents = p.total;
    merchant = p.merchant;
  } else {
    amount_cents = v.positiveAmount(input.amount, 'Betrag', errors);
  }
  const start_date = input.start_date === undefined
    ? rec.start_date
    : v.date(input.start_date, 'Startdatum', errors);
  const interval = readInterval(input, errors, start_date || rec.start_date);
  if (start_date && interval.end_date && interval.end_date < start_date) errors.push('Das Enddatum liegt vor dem Startdatum.');
  if (errors.length) throw new ValidationError(errors);

  const changes = { amount_cents, description, note, ...interval };
  if (rec.type === 'expense') Object.assign(changes, { merchant, items, category_id: null });

  if (start_date !== rec.start_date) {
    changes.start_date = start_date;
    return repos.transaction(async () => {
      const updated = { ...rec, ...changes };
      const rebuild = await rebuildFromStart(repos, rec, updated, today);
      const saved = await repos.recurring.update(rec.id, { ...changes, last_generated_date: rebuild.last });
      return Object.assign(saved, { rebuild });
    });
  }

  const rhythmChanged = RHYTHM_FIELDS.some((f) => (rec[f] ?? null) !== (interval[f] ?? null));
  if (rhythmChanged && rec.last_generated_date) {
    const next = nextOccurrenceAfter({ ...rec, end_date: null }, rec.last_generated_date);
    changes.start_date = next || addDays(rec.last_generated_date, 1);
  }
  return repos.recurring.update(rec.id, changes);
}

/**
 * Pausieren / Fortsetzen. Beim Fortsetzen werden Termine aus der Pause nicht
 * nachgebucht, der heutige Termin aber schon.
 */
async function setActive(repos, userId, id, active, today = todayIso()) {
  const rec = await getForUser(repos, userId, id);
  if (!active) return repos.recurring.update(rec.id, { active: false });
  const yesterday = addDays(today, -1);
  const last = rec.last_generated_date && rec.last_generated_date > yesterday ? rec.last_generated_date : yesterday;
  return repos.transaction(async () => {
    const updated = await repos.recurring.update(rec.id, { active: true, last_generated_date: last });
    await generateFor(repos, updated, today);
    return updated;
  });
}

/** Vorlage löschen; bereits gebuchte Termine bleiben bestehen. */
async function deleteRecurring(repos, userId, id) {
  const rec = await getForUser(repos, userId, id);
  await repos.recurring.remove(rec.id);
}

module.exports = {
  UNIT_LABELS, describeInterval, nextOccurrenceAfter, readRecurringOptions, createFromForm, generateFor, generateDue,
  listForUser, getForUser, updateRecurring, setActive, deleteRecurring,
};
