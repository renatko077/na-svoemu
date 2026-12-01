import { api, escape, money, statuses } from './common.js';

const token = location.hash.slice(1);
const status = document.querySelector('#receipt-status');
const receipt = document.querySelector('#receipt');
const copy = document.querySelector('#copy-link');
const refresh = document.querySelector('#refresh');
const feedback = document.querySelector('#copy-status');
let card;

async function show() {
  refresh.disabled = true;
  try {
    const data = await api('/api/receipt', { headers: { Authorization: 'Bearer ' + token } });
    card = data.card;
    const next = {
      new: 'Збережіть це посилання. Тут з’явиться відповідь продавця після перевірки наявності й доставки.',
      approved: 'Продавець підтвердив вашу заявку. Вартість товарів наведено нижче.',
      paid: 'Переказ отримано. Деталі відправлення узгоджує продавець.',
      cancelled: 'Цю заявку скасовано.'
    };
    status.textContent = `${data.id} · ${statuses[data.status]}`;
    receipt.innerHTML = `<p>${next[data.status]}</p><ul class="utility-list">${data.items.map(item => `<li>${escape(item.name)} × ${item.quantity}</li>`).join('')}</ul>
      <p class="cart-total"><span>Разом за товари</span><strong>${money(data.total)}</strong></p>
      ${card ? `<div class="receipt-card"><p>Картка для переказу</p><strong>${escape(card)}</strong><button class="button" id="copy-card">Копіювати номер</button></div>` : ''}`;
    receipt.hidden = false;
    copy.hidden = false;
  } catch (error) {
    status.textContent = error.message;
    receipt.hidden = true;
    copy.hidden = true;
  } finally {
    refresh.hidden = false;
    refresh.disabled = false;
  }
}

async function copyText(value, label) {
  try {
    await navigator.clipboard.writeText(value);
    feedback.textContent = label;
  } catch {
    feedback.textContent = 'Скопіюйте потрібні дані вручну.';
  }
}

receipt.addEventListener('click', event => {
  if (event.target.id === 'copy-card' && card) copyText(card.replaceAll(' ', ''), 'Номер скопійовано.');
});
copy.addEventListener('click', () => copyText(location.href, 'Посилання скопійовано.'));
refresh.addEventListener('click', show);
if (/^[\w-]{32}$/.test(token)) await show();
else status.textContent = 'Відкрийте посилання, яке отримали після оформлення заявки.';
