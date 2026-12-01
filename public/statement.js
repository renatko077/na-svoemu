import { api, escape, money } from './common.js';

const $ = selector => document.querySelector(selector);
const status = $('#statement-status');
const rows = $('#statement-rows');
const filters = $('#statement-filters');
const search = $('#statement-search');
const filter = $('#statement-filter');
const count = $('#statement-count');
const prev = $('#statement-prev');
const next = $('#statement-next');
const dialog = $('#statement-link');
const form = $('#statement-link-form');
const productSearch = $('#statement-product-search');
const checklist = $('#statement-products');
const unlink = $('#unlink-statement');
const pageSize = 25;
const plural = new Intl.PluralRules('uk');

let page = 0;
let sequence = 0;
let transactions = [];
let products = new Map();
let activeTransaction;

function counted(count, forms) {
  return `${count} ${forms[plural.select(count)] || forms.many}`;
}

function description(transaction) {
  return `${transaction.date} · ${transaction.time} · ${money(transaction.amountMinor / 100)}`;
}

function productLink(id) {
  const product = products.get(id);
  return product ? `<a href="/?product=${encodeURIComponent(id)}" target="_blank" rel="noopener">${escape(product.name)}</a>` : `Артикул ${escape(id)}`;
}

function renderTransaction(transaction) {
  const { date, time, direction, details, amountMinor, counterparty, candidates, link } = transaction;
  const hint = candidates.length
    ? `<details class="statement-candidates"><summary>Можливі збіги за сумою (${candidates.length})</summary><ul>${candidates.map(candidate => {
        const product = products.get(candidate.id);
        return `<li>${productLink(candidate.id)} · ${money(product.price)} <span class="muted">(${candidate.exact ? 'рівна ціна' : 'у межах цінового діапазону'})</span></li>`;
      }).join('')}</ul></details>`
    : transaction.eligible ? '<p class="muted">Збігів за сумою немає.</p>' : '';
  return `<article class="statement-row">
    <div class="statement-line"><strong>${escape(date)} · ${escape(time)}</strong>
      <strong class="statement-amount ${direction}">${direction === 'credit' ? '+' : ''}${money(amountMinor / 100)}</strong></div>
    <p>${escape(details)}${counterparty ? ` · ${escape(counterparty)}` : ''}</p>
    <p class="muted">Сторінка ${transaction.page}, операція ${transaction.row}</p>
    ${link ? `<p><strong>Звірено вручну</strong> · ${link.products.map(productLink).join(' · ')}</p><p class="muted">${escape(link.evidence)}</p>` : hint}
    ${transaction.eligible ? `<button class="button statement-action" type="button" data-statement-id="${escape(transaction.id)}">${link ? 'Редагувати зв’язок' : 'Звірити вручну'}</button>` : ''}
  </article>`;
}

function render() {
  const term = search.value.toLocaleLowerCase('uk').trim();
  const visible = transactions.filter(transaction => {
    const { direction, eligible, candidates, link } = transaction;
    const include = {
      all: true, credit: direction === 'credit', debit: direction === 'debit',
      potential: candidates.length > 0 && !link, linked: Boolean(link),
      unmatched: eligible && !candidates.length && !link
    }[filter.value];
    if (!include || !term) return include;
    const ids = link?.products ?? candidates.map(candidate => candidate.id);
    const names = ids.map(id => `${id} ${products.get(id)?.name || ''}`).join(' ');
    return `${description(transaction)} ${Math.abs(transaction.amountMinor / 100)} ${transaction.counterparty} ${transaction.details} ${names}`.toLocaleLowerCase('uk').includes(term);
  });
  page = Math.max(0, Math.min(page, Math.ceil(visible.length / pageSize) - 1));
  const start = page * pageSize;
  rows.innerHTML = visible.slice(start, start + pageSize).map(renderTransaction).join('');
  count.textContent = visible.length ? `Операції ${start + 1}–${Math.min(start + pageSize, visible.length)} з ${visible.length}` : 'Операцій за цим фільтром немає.';
  $('#statement-pages').hidden = visible.length <= pageSize;
  prev.disabled = page === 0;
  next.disabled = start + pageSize >= visible.length;
}

export function clearStatement() {
  sequence++;
  transactions = [];
  products = new Map();
  page = 0;
  status.textContent = '';
  count.textContent = '';
  rows.replaceChildren();
  checklist.replaceChildren();
  form.reset();
  if (dialog.open) dialog.close();
  filters.hidden = true;
  $('#statement-guide').hidden = true;
  $('#statement-pages').hidden = true;
}

export async function loadStatement() {
  const request = ++sequence;
  status.textContent = 'Завантажуємо виписку…';
  try {
    const data = await api('/api/admin/statement');
    if (request !== sequence) return;
    if (!data.statement) {
      clearStatement();
      status.textContent = 'Виписку ще не імпортовано.';
      return;
    }
    const { summary, transactions: entries } = data.statement;
    transactions = entries;
    products = new Map(data.products.map(product => [product.id, product]));
    const operationCount = counted(transactions.length, { one: 'операція', few: 'операції', many: 'операцій' });
    const pageCount = counted(summary.sourcePageCount, { one: 'сторінка', few: 'сторінки', many: 'сторінок' });
    status.textContent = `${summary.periodStart}–${summary.periodEnd} · ${operationCount} · ${pageCount}`;
    filters.hidden = false;
    $('#statement-guide').hidden = false;
    render();
  } catch (error) {
    if (request === sequence) {
      clearStatement();
      status.textContent = error.message;
    }
  }
}

function showLink(transaction) {
  activeTransaction = transaction;
  $('#statement-link-operation').textContent = description(transaction);
  $('#statement-link-error').textContent = '';
  productSearch.value = '';
  form.elements.evidence.value = transaction.link?.evidence || '';
  unlink.hidden = !transaction.link;
  const first = new Set([...(transaction.link?.products || []), ...transaction.candidates.map(item => item.id)]);
  const priority = [...first].map(id => products.get(id)).filter(Boolean);
  const choices = [...priority, ...[...products.values()].filter(product => !first.has(product.id))];
  checklist.innerHTML = choices.map(product => `<label class="statement-choice"><input type="checkbox" name="product" value="${escape(product.id)}" ${transaction.link?.products.includes(product.id) ? 'checked' : ''}><span>${escape(product.id)} · ${escape(product.name)}</span></label>`).join('');
  dialog.showModal();
}

async function saveLink(remove = false) {
  const data = new FormData(form);
  const productIds = remove ? [] : data.getAll('product');
  const error = $('#statement-link-error');
  error.textContent = '';
  if (!remove && !productIds.length) {
    error.textContent = 'Виберіть хоча б один товар.';
    return;
  }
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  unlink.disabled = true;
  const transaction = activeTransaction;
  try {
    const result = await api('/api/admin/statement', { method: 'PATCH', json: { id: transaction.id, productIds, evidence: data.get('evidence') } });
    transaction.link = result.link;
    dialog.close();
    render();
    (rows.querySelector(`[data-statement-id="${transaction.id}"]`) || filter).focus();
  } catch (problem) {
    error.textContent = problem.message;
  } finally {
    submit.disabled = false;
    unlink.disabled = false;
  }
}

for (const input of [filter, search]) input.addEventListener('input', () => { page = 0; render(); });
prev.addEventListener('click', () => { page--; render(); count.scrollIntoView({ block: 'center' }); });
next.addEventListener('click', () => { page++; render(); count.scrollIntoView({ block: 'center' }); });
rows.addEventListener('click', event => {
  const button = event.target.closest('[data-statement-id]');
  if (button) showLink(transactions.find(transaction => transaction.id === button.dataset.statementId));
});
productSearch.addEventListener('input', () => {
  const query = productSearch.value.toLocaleLowerCase('uk').trim();
  for (const label of checklist.children) label.hidden = !label.textContent.toLocaleLowerCase('uk').includes(query);
});
form.addEventListener('submit', event => { event.preventDefault(); saveLink(); });
unlink.addEventListener('click', () => saveLink(true));
$('#close-statement-link').addEventListener('click', () => dialog.close());
