'use strict';

// Rhythmus-Felder nur zeigen, wenn „regelmäßig“ angehakt ist.
document.querySelectorAll('[data-toggle]').forEach((checkbox) => {
  const target = document.getElementById(checkbox.dataset.toggle);
  const update = () => { target.hidden = !checkbox.checked; };
  checkbox.addEventListener('change', update);
  update();
});

// Sicherheitsabfrage vor dem Löschen.
document.querySelectorAll('form[data-confirm]').forEach((form) => {
  form.addEventListener('submit', (event) => {
    if (!window.confirm(form.dataset.confirm)) event.preventDefault();
  });
});

// Tag/Monat nur bei passender Einheit zeigen (Monat: Tag, Jahr: Tag + Monat).
document.querySelectorAll('[data-interval-unit]').forEach((select) => {
  const form = select.form;
  const update = () => {
    form.querySelectorAll('[data-units]').forEach((field) => {
      field.hidden = !field.dataset.units.split(' ').includes(select.value);
    });
  };
  select.addEventListener('change', update);
  update();
});

// Hell/Dunkel-Umschalter: sofort umschalten und für den Nutzer speichern.
document.querySelectorAll('form[data-theme-toggle]').forEach((form) => {
  const root = document.documentElement;
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
  const effective = () => root.dataset.theme || (systemDark.matches ? 'dark' : 'light');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const next = effective() === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    document.querySelector('meta[name=color-scheme]')?.setAttribute('content', next);
    form.elements.theme.value = next === 'dark' ? 'light' : 'dark';
    const body = new URLSearchParams(new FormData(form));
    body.set('theme', next);
    try {
      const res = await fetch(form.action, {
        method: 'POST',
        headers: { 'x-requested-with': 'fetch', 'content-type': 'application/x-www-form-urlencoded' },
        body,
      });
      if (!res.ok) throw new Error(res.statusText);
    } catch {
      form.submit(); // Fallback: normales Formular (lädt die Seite neu)
    }
  });
});

// Handbuch: Kapitelliste auf schmalen Bildschirmen eingeklappt starten.
const manualNav = document.querySelector('.manual-nav-details');
if (manualNav && window.matchMedia('(max-width: 1024px)').matches) manualNav.open = false;

// ---- Ausgaben: Geschäft (Pflicht bei Einkaufs-Kategorien) und Artikelliste ----

const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

/** Euro-Eingabe in Cent (wie auf dem Server: „1.234,56“, „1234.56“, „12,5“). */
function parseEuro(text) {
  let t = String(text || '').replace(/[\s€]/g, '');
  if (!t) return null;
  const negative = /^[-−]/.test(t);
  t = t.replace(/^[-−]/, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return negative ? -cents : cents;
}

function parseQty(text) {
  const t = String(text || '').trim();
  if (!t) return 1;
  return /^\d{1,6}$/.test(t) && Number(t) > 0 ? Number(t) : null;
}

// Positionen einer Ausgabe: Summe = Betrag, Geschäft Pflicht bei 🛒-Kategorien,
// Kategorie aus dem Gedächtnis „Artikel → Kategorie“ vorausfüllen
document.querySelectorAll('[data-items]').forEach((box) => {
  const form = box.closest('form');
  const body = box.querySelector('[data-items-body]');
  const template = box.querySelector('[data-item-template]');
  const sumOut = box.querySelector('[data-items-sum]');
  const amountOut = form.querySelector('[data-amount-output]');
  const merchantField = form.querySelector('[data-merchant-field]');
  const memoryEl = box.querySelector('[data-article-memory]');
  let memory = {};
  try { memory = JSON.parse(memoryEl?.textContent || '{}'); } catch { memory = {}; }
  const normalize = (name) => String(name).trim().toLowerCase().replace(/\s+/g, ' ');

  const recalc = () => {
    let sum = 0;
    let count = 0;
    let shopping = false;
    body.querySelectorAll('[data-item-row]').forEach((row) => {
      const qty = parseQty(row.querySelector('[name=item_qty]').value);
      const price = parseEuro(row.querySelector('[name=item_price]').value);
      const out = row.querySelector('[data-item-total]');
      const select = row.querySelector('[data-item-category]');
      if (select.selectedOptions[0]?.hasAttribute('data-shopping')) shopping = true;
      if (qty !== null && price !== null) {
        const total = Math.round(qty * price);
        out.textContent = euro.format(total / 100);
        sum += total;
        count += 1;
      } else {
        out.textContent = '';
      }
    });
    const text = count ? euro.format(sum / 100) : '–';
    sumOut.textContent = count > 1 ? `Summe: ${text}` : '';
    if (amountOut) amountOut.textContent = text;
    if (merchantField) {
      merchantField.querySelector('input').required = shopping;
      merchantField.querySelector('[data-merchant-hint]').textContent = shopping ? '(Pflicht – eine Position ist ein Einkauf 🛒)' : '(optional)';
    }
  };

  // Kategorie vorschlagen, solange sie nicht von Hand gewählt wurde
  const suggest = (row) => {
    const select = row.querySelector('[data-item-category]');
    if (select.hasAttribute('data-manual')) return;
    const id = memory[normalize(row.querySelector('[name=item_name]').value)];
    if (id && select.querySelector(`option[value="${CSS.escape(id)}"]`)) {
      select.value = id;
      select.classList.add('suggested');
    }
  };

  box.querySelector('[data-add-item]').addEventListener('click', () => {
    body.append(template.content.cloneNode(true));
    body.lastElementChild.querySelector('[name=item_name]').focus();
    recalc();
  });
  body.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-item]');
    if (!button) return;
    const row = button.closest('[data-item-row]');
    if (body.querySelectorAll('[data-item-row]').length > 1) row.remove();
    else {
      row.querySelectorAll('input').forEach((i) => { i.value = i.name === 'item_qty' ? '1' : ''; });
      const select = row.querySelector('select');
      select.value = '';
      select.removeAttribute('data-manual');
    }
    recalc();
  });
  body.addEventListener('input', (event) => {
    if (event.target.name === 'item_name') suggest(event.target.closest('[data-item-row]'));
    recalc();
  });
  body.addEventListener('change', (event) => {
    if (event.target.matches('[data-item-category]')) {
      event.target.toggleAttribute('data-manual', Boolean(event.target.value));
      event.target.classList.remove('suggested');
    }
    recalc();
  });
  recalc();
});

// Mehrfachauswahl in Filtern: Text der Zusammenfassung aktualisieren, „Alle“ und Schließen bei Klick daneben
document.querySelectorAll('[data-multiselect]').forEach((box) => {
  const summary = box.querySelector('[data-multiselect-summary]');
  const clear = box.querySelector('[data-multiselect-clear]');
  const label = box.closest('.multiselect').querySelector('.multiselect-label').textContent.trim();
  const update = () => {
    const chosen = [...box.querySelectorAll('input[type=checkbox]:checked')].map((i) => i.dataset.label);
    const text = !chosen.length ? 'Alle' : chosen.length <= 2 ? chosen.join(', ') : `${chosen.length} ausgewählt`;
    summary.textContent = text;
    summary.setAttribute('aria-label', `${label}: ${text}`);
    clear.hidden = !chosen.length;
  };
  box.addEventListener('change', update);
  clear.addEventListener('click', () => {
    box.querySelectorAll('input[type=checkbox]').forEach((i) => { i.checked = false; });
    update();
  });
});
document.addEventListener('click', (event) => {
  document.querySelectorAll('[data-multiselect][open]').forEach((box) => {
    if (!box.contains(event.target)) box.removeAttribute('open');
  });
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  document.querySelectorAll('[data-multiselect][open]').forEach((box) => {
    box.removeAttribute('open');
    box.querySelector('summary').focus();
  });
});

// Handy-Menü: ☰ klappt die Menüpunkte auf und zu
document.querySelectorAll('[data-nav-toggle]').forEach((button) => {
  const nav = button.closest('[data-site-nav]');
  const setOpen = (open) => {
    nav.classList.toggle('menu-open', open);
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', open ? 'Menü schließen' : 'Menü öffnen');
  };
  button.addEventListener('click', () => setOpen(!nav.classList.contains('menu-open')));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && nav.classList.contains('menu-open')) { setOpen(false); button.focus(); }
  });
});
