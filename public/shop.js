import { api, escape, money } from './common.js';

const $ = selector => document.querySelector(selector);
const grid = $('#products');
const filters = $('#filters');
const status = $('#catalog-status');
const detail = $('#product-dialog');
const cartDialog = $('#cart-dialog');
const checkout = $('#checkout');
const favoritesToggle = $('#open-favorites');
const search = $('#search');
const sort = $('#sort');
const bag = $('#open-cart');
const more = $('#more-products');
const pageSize = 24;
const cartKey = 'na-svoiemu:cart';
const favoriteKey = 'na-svoiemu:favorites';
const heart = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.7a5.4 5.4 0 0 0-7.6 0L12 5.9l-1.2-1.2a5.4 5.4 0 0 0-7.6 7.6L12 21l8.8-8.7a5.4 5.4 0 0 0 0-7.6Z"/></svg>';
let catalog = [];
let products = new Map();
let activeCategory = '';
let onlyFavorites = false;
let cart = new Map();
let favorites = new Set();
let toastTimer;
let visibleLimit = pageSize;

function storage(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* The cart stays available for this visit. */ }
}

function notice(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2300);
}

function showFilters() {
  const categories = ['', ...new Set(catalog.map(product => product.category))];
  filters.innerHTML = categories.map(category => `<button class="filter" data-category="${escape(category)}" aria-pressed="${activeCategory === category}">${escape(category || 'Уся добірка')}</button>`).join('');
}

function renderCatalog(reset = true) {
  if (reset) visibleLimit = pageSize;
  const query = search.value.trim().toLocaleLowerCase('uk');
  const visible = catalog.filter(product => {
    const text = `${product.name} ${product.category} ${product.id}`.toLocaleLowerCase('uk');
    return (!activeCategory || product.category === activeCategory) && (!onlyFavorites || favorites.has(product.id)) && query.split(/\s+/).every(word => text.includes(word));
  });
  if (sort.value !== 'default') visible.sort((a, b) => sort.value === 'asc' ? a.price - b.price : b.price - a.price);
  const shown = visible.slice(0, visibleLimit);
  more.hidden = shown.length === visible.length;
  status.textContent = visible.length ? `${onlyFavorites ? 'Обране · ' : ''}Показано ${shown.length} з ${visible.length}` : (onlyFavorites ? 'У цій добірці немає обраних речей.' : 'За цим запитом нічого не знайдено.');
  grid.innerHTML = shown.map(product => {
    const { id, image, price } = product;
    const name = escape(product.name);
    return `<article class="product">
      <button class="product-image" data-detail="${id}" aria-label="Переглянути ${name}"><img src="${escape(image)}" alt="${name}" loading="lazy" width="414" height="414"></button>
      <button class="icon-btn heart" data-favorite="${id}" aria-label="Обране: ${name}" aria-pressed="${favorites.has(id)}">${heart}</button>
      <div class="product-info"><p class="product-category">${escape(product.category)}</p><h3><button class="product-name" data-detail="${id}">${name}</button></h3>
      <div class="product-bottom"><span class="price">${money(price)}</span><button class="plus" data-add="${id}" aria-label="До кошика: ${name}">+</button></div></div>
    </article>`;
  }).join('');
}

function showDetail(id) {
  const product = products.get(id);
  if (!product) return;
  const name = escape(product.name);
  $('#product-detail').innerHTML = `<div class="detail-grid"><img src="${escape(product.image)}" alt="${name}" width="414" height="414">
    <div class="detail-copy"><p class="product-category">${escape(product.category)} · Артикул ${id}</p><h2 id="detail-title">${name}</h2>
    <p class="price">${money(product.price)}</p><a class="muted" href="${escape(product.source)}" target="_blank" rel="noopener noreferrer">Джерело ілюстрації</a><div class="detail-actions">
      <button class="button primary" data-add="${id}">До кошика</button>
      <button class="icon-btn" data-favorite="${id}" aria-label="Обране: ${name}" aria-pressed="${favorites.has(id)}">${heart}</button>
    </div></div></div>`;
  if (!detail.open) detail.showModal();
}

function updateCart(id, quantity) {
  if (!products.has(id)) return;
  if (quantity > 10) return notice('До 10 одиниць одного товару в заявці.');
  if (quantity > 0) cart.set(id, quantity);
  else cart.delete(id);
  save(cartKey, [...cart]);
  renderCart();
}

function renderCart() {
  const items = [...cart].map(([id, quantity]) => ({ ...products.get(id), quantity }));
  const count = items.reduce((total, item) => total + item.quantity, 0);
  $('#cart-count').textContent = count;
  bag.setAttribute('aria-label', `Кошик (${count})`);
  checkout.hidden = count === 0;
  const content = $('#cart-content');
  if (!count) {
    content.innerHTML = '<p>Кошик поки порожній.</p><button class="button" data-close>Повернутися до добірки</button>';
    return;
  }
  const total = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  content.innerHTML = items.map(({ id, image, name, quantity, price }) => `<div class="cart-row">
    <img src="${escape(image)}" alt="" width="64" height="64"><div><h3>${escape(name)}</h3><div class="quantity">
      <button data-change="${id}" data-amount="-1" aria-label="Зменшити кількість: ${escape(name)}">−</button><span>${quantity}</span>
      <button data-change="${id}" data-amount="1" aria-label="Збільшити кількість: ${escape(name)}" ${quantity === 10 ? 'disabled' : ''}>+</button>
      <button class="remove" data-change="${id}" data-amount="0" aria-label="Видалити: ${escape(name)}">×</button></div></div>
    <span class="price">${money(price * quantity)}</span></div>`).join('') + `<div class="cart-total"><span>Разом за товари</span><span>${money(total)}</span></div>`;
}

filters.addEventListener('click', event => {
  const button = event.target.closest('[data-category]');
  if (!button) return;
  activeCategory = button.dataset.category;
  for (const filter of filters.children) filter.setAttribute('aria-pressed', filter === button);
  renderCatalog();
});

favoritesToggle.addEventListener('click', () => {
  onlyFavorites = !onlyFavorites;
  favoritesToggle.setAttribute('aria-pressed', onlyFavorites);
  activeCategory = '';
  search.value = '';
  showFilters();
  renderCatalog();
  window.location.hash = 'catalog';
  $('#catalog-title').setAttribute('tabindex', '-1');
  $('#catalog-title').focus({ preventScroll: true });
});

bag.addEventListener('click', () => cartDialog.showModal());
search.addEventListener('input', renderCatalog);
sort.addEventListener('change', renderCatalog);
more.addEventListener('click', () => {
  const firstNew = visibleLimit;
  visibleLimit += pageSize;
  renderCatalog(false);
  grid.children[firstNew]?.querySelector('[data-detail]').focus();
});

document.addEventListener('error', event => {
  const image = event.target;
  if (image instanceof HTMLImageElement && image.src.startsWith('https://') && !image.src.startsWith(location.origin + '/')) {
    image.src = '/assets/mark.webp';
    image.classList.add('image-unavailable');
  }
}, true);

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) {
    if (event.target === detail) detail.close();
    return;
  }
  const data = button.dataset;
  if ('close' in data) button.closest('dialog').close();
  if (data.detail) showDetail(data.detail);
  if (data.add) {
    const quantity = cart.get(data.add) || 0;
    updateCart(data.add, quantity + 1);
    if (quantity < 10) {
      if (detail.open) detail.close();
      notice('Додано до кошика');
    }
  }
  if (data.favorite) {
    const id = data.favorite;
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);
    save(favoriteKey, [...favorites]);
    for (const item of document.querySelectorAll(`[data-favorite="${id}"]`)) item.setAttribute('aria-pressed', favorites.has(id));
    if (onlyFavorites && !favorites.has(id)) {
      renderCatalog();
      if (!detail.open) (grid.querySelector('[data-favorite]') || search).focus();
    }
  }
  if (data.change) {
    const change = Number(data.amount);
    updateCart(data.change, change ? (cart.get(data.change) || 0) + change : 0);
    const replacement = cartDialog.querySelector(`[data-change="${data.change}"][data-amount="${change}"]:not(:disabled)`);
    (replacement || cartDialog.querySelector('.drawer-content button:not(:disabled)') || cartDialog.querySelector('.close')).focus();
  }
});

checkout.addEventListener('submit', async event => {
  event.preventDefault();
  const fields = $('#checkout-fields');
  const errorMessage = $('#checkout-error');
  const values = Object.fromEntries(new FormData(checkout));
  const items = [...cart].map(([id, quantity]) => ({ id, quantity }));
  errorMessage.hidden = true;
  fields.disabled = true;
  for (const button of cartDialog.querySelectorAll('[data-change]')) button.disabled = true;
  try {
    const { token } = await api('/api/orders', { method: 'POST', json: { ...values, items } });
    save(cartKey, []);
    window.location.assign('/zamovlennia#' + token);
  } catch (error) {
    errorMessage.textContent = error.message;
    errorMessage.hidden = false;
    fields.disabled = false;
    renderCart();
  }
});

try {
  catalog = await api('/api/catalog');
  products = new Map(catalog.map(product => [product.id, product]));
  const previousCart = storage(cartKey);
  const previousFavorites = storage(favoriteKey);
  if (Array.isArray(previousCart)) cart = new Map(previousCart.filter(entry => Array.isArray(entry) && products.has(entry[0]) && Number.isInteger(entry[1]) && entry[1] > 0 && entry[1] <= 10));
  if (Array.isArray(previousFavorites)) favorites = new Set(previousFavorites.filter(id => products.has(id)));
  showFilters();
  renderCatalog();
  showDetail(new URLSearchParams(location.search).get('product'));
} catch {
  status.textContent = 'Не вдалося завантажити добірку. Оновіть сторінку.';
}
renderCart();
