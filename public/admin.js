import { api, escape, money, statuses } from './common.js';
import { clearStatement, loadStatement } from './statement.js';

const login = document.querySelector('#login');
const actions = document.querySelector('#admin-actions');
const status = document.querySelector('#admin-status');
const requests = document.querySelector('#requests');
const views = document.querySelector('#admin-views');
const orderButton = document.querySelector('#show-orders');
const statementButton = document.querySelector('#show-statement');
const statementPanel = document.querySelector('#statement-panel');
let showingStatement = false;
const time = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Kyiv' });

function render(orders) {
  status.textContent = orders.length ? `Заявок: ${orders.length}` : 'Заявок поки немає.';
  requests.innerHTML = orders.map(order => {
    const who = order.customer;
    const options = Object.entries(statuses).map(([key, title]) => `<option value="${key}" ${order.status === key ? 'selected' : ''}>${title}</option>`).join('');
    return `<article class="admin-order"><h2>${escape(order.id)} · ${time.format(new Date(order.created))}</h2>
      <p>${escape(who.name)} · <a href="tel:${escape(who.phone.replace(/[^+\d]/g, ''))}">${escape(who.phone)}</a></p>
      <p>${escape(who.city)} · Нова пошта, ${escape(who.branch)}</p>
      <p>${order.items.map(item => `${escape(item.name)} × ${item.quantity}`).join(' · ')}</p>
      <strong>${money(order.total)}</strong>
      <form data-order="${escape(order.id)}"><label>Статус<select name="status">${options}</select></label>
        <button class="button" type="submit">Зберегти</button><p class="muted" role="status"></p></form></article>`;
  }).join('');
}

async function load() {
  try {
    const orders = await api('/api/admin/orders');
    login.hidden = true;
    actions.hidden = false;
    views.hidden = false;
    render(orders);
    if (showingStatement) await loadStatement();
  } catch (error) {
    status.textContent = error.message;
    if (error.status === 401) {
      showView(false);
      login.hidden = false;
      actions.hidden = true;
      views.hidden = true;
      statementPanel.hidden = true;
      clearStatement();
      requests.replaceChildren();
    }
  }
}

function showView(statement) {
  showingStatement = statement;
  orderButton.setAttribute('aria-pressed', !statement);
  statementButton.setAttribute('aria-pressed', statement);
  requests.hidden = statement;
  statementPanel.hidden = !statement;
  status.hidden = statement;
  if (statement) loadStatement();
}

orderButton.addEventListener('click', () => showView(false));
statementButton.addEventListener('click', () => showView(true));

login.addEventListener('submit', async event => {
  event.preventDefault();
  const button = login.querySelector('button');
  button.disabled = true;
  try {
    await api('/api/admin/session', { method: 'POST', json: { password: login.elements.password.value } });
    login.reset();
    await load();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

requests.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('button');
  const feedback = form.querySelector('p');
  button.disabled = true;
  try {
    await api('/api/admin/orders', { method: 'PATCH', json: { id: form.dataset.order, status: form.elements.status.value } });
    feedback.textContent = 'Статус збережено.';
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelector('#reload').addEventListener('click', load);
document.querySelector('#logout').addEventListener('click', async () => {
  try { await api('/api/admin/session', { method: 'DELETE' }); } catch (error) { status.textContent = error.message; }
  showView(false);
  await load();
});
await load();
