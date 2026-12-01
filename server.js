import { createServer } from 'node:http';
import { createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = fileURLToPath(new URL('.', import.meta.url));
const catalog = JSON.parse(readFileSync(join(root, 'data/catalog.json'), 'utf8'));
const products = new Map(catalog.map(product => [product.id, product]));
const imageSources = [...new Set(catalog.map(product => new URL(product.image).origin))];
const dataDir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || join(root, 'runtime');
const password = process.env.ADMIN_PASSWORD || '';
const minimumPasswordLength = 8;
const paymentCard = (process.env.PAYMENT_CARD || '').replace(/[ -]/g, '');
const statementKey = process.env.STATEMENT_KEY || '';
const configuredCard = /^\d{16}$/.test(paymentCard) ? paymentCard.match(/.{4}/g).join(' ') : null;
const states = ['new', 'approved', 'paid', 'cancelled'];
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(join(dataDir, 'orders.sqlite'));
db.exec(`PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, receipt TEXT UNIQUE NOT NULL, created TEXT NOT NULL,
    customer TEXT NOT NULL, items TEXT NOT NULL, total INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'new'
  );
  CREATE TABLE IF NOT EXISTS statement_links (
    transaction_id TEXT PRIMARY KEY, product_ids TEXT NOT NULL, evidence TEXT NOT NULL
  );`);

const mediaTypes = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', webp: 'image/webp', woff2: 'font/woff2' };
const staticFiles = new Map();
for (const file of readdirSync(join(root, 'public'), { recursive: true })) {
  const type = mediaTypes[file.split('.').at(-1)];
  if (type) staticFiles.set('/' + file.replaceAll('\\', '/'), { file, type });
}
const pages = { '/': '/index.html', '/zamovlennia': '/order.html', '/keruvannia': '/admin.html' };
const limits = new Map();

function limited(req, group, max, windowMs) {
  const now = Date.now();
  if (limits.size > 2000) {
    for (const [key, record] of limits) if (now >= record.until) limits.delete(key);
    if (limits.size > 2000) return true;
  }
  const ip = req.headers['x-real-ip'] || req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress;
  const key = `${group}:${ip}`;
  const record = limits.get(key);
  if (!record || now >= record.until) {
    limits.set(key, { count: 1, until: now + windowMs });
    return false;
  }
  return ++record.count > max;
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

function invalid(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

async function body(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw invalid('Потрібен формат JSON.', 415);
  if (Number(req.headers['content-length']) > 12_000) throw invalid('Дані заявки завеликі.', 413);
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 12_000) throw invalid('Дані заявки завеликі.', 413);
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* Invalid JSON uses the same response as a non-object body. */ }
  throw invalid('Не вдалося прочитати дані заявки.');
}

function field(data, key, min, max) {
  const value = typeof data[key] === 'string' ? data[key].trim() : '';
  if (value.length < min || value.length > max || /[\u0000-\u001f]/u.test(value)) throw invalid('Перевірте ім’я та контактні дані.');
  return value;
}

function equal(left, right) {
  const a = createHash('sha256').update(left).digest();
  const b = createHash('sha256').update(right).digest();
  return timingSafeEqual(a, b);
}

function signature(value) {
  return createHmac('sha256', password).update(value).digest('base64url');
}

function isAdmin(req) {
  if (password.length < minimumPasswordLength) return false;
  const cookie = (req.headers.cookie || '').split('; ').find(part => part.startsWith('ns_session='));
  const [expires, nonce, mac] = (cookie?.slice(11) || '').split('.');
  return /^\d{13}$/.test(expires) && Number(expires) > Date.now() && Boolean(nonce && mac && equal(signature(`${expires}.${nonce}`), mac));
}

function cookie(req, value, maxAge) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `ns_session=${value}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function receiptHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function readStatement() {
  let bytes;
  try {
    bytes = readFileSync(join(dataDir, 'statement.enc'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!/^[\da-f]{64}$/i.test(statementKey) || bytes.subarray(0, 4).toString() !== 'NS01') {
    throw invalid('Не вдалося відкрити імпортовану виписку.', 503);
  }
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(statementKey, 'hex'), bytes.subarray(4, 16));
  decipher.setAuthTag(bytes.subarray(16, 32));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(32)), decipher.final()]).toString('utf8'));
}

function statementView() {
  const statement = readStatement();
  if (!statement) return { statement: null };
  const links = new Map(db.prepare('SELECT transaction_id, product_ids, evidence FROM statement_links').all()
    .map(row => [row.transaction_id, { products: JSON.parse(row.product_ids), evidence: row.evidence }]));
  const transactions = statement.transactions.map(transaction => {
    const candidates = transaction.eligible ? catalog.filter(product => {
      const { amountMinor } = transaction;
      const { price, priceFrom, priceTo } = product;
      const sourcePriceIsCurrent = price === Math.round((priceFrom + priceTo) / 2);
      return amountMinor === price * 100 || (sourcePriceIsCurrent && amountMinor >= priceFrom * 100 && amountMinor <= priceTo * 100);
    }).sort((a, b) => Math.abs(a.price * 100 - transaction.amountMinor) - Math.abs(b.price * 100 - transaction.amountMinor)) : [];
    return {
      ...transaction,
      candidates: candidates.map(product => ({ id: product.id, exact: product.price * 100 === transaction.amountMinor })),
      link: links.get(transaction.id) || null
    };
  });
  return {
    statement: { summary: statement.summary, transactions },
    products: catalog.map(({ id, name, price }) => ({ id, name, price }))
  };
}

async function updateStatementLink(req, res) {
  const { id, productIds, evidence } = await body(req);
  const transaction = typeof id === 'string' && readStatement()?.transactions.find(item => item.id === id);
  if (!transaction || !transaction.eligible) throw invalid('Цю операцію не можна зіставити з товарами.', 404);
  if (!Array.isArray(productIds) || productIds.length > 10 || new Set(productIds).size !== productIds.length || productIds.some(product => !products.has(product))) {
    throw invalid('Виберіть до 10 різних товарів із каталогу.');
  }
  if (!productIds.length) {
    db.prepare('DELETE FROM statement_links WHERE transaction_id = ?').run(id);
    return json(res, 200, { link: null });
  }
  const note = typeof evidence === 'string' ? evidence.trim() : '';
  if (note.length < 5 || note.length > 250) throw invalid('Укажіть джерело звірки, від 5 до 250 символів.');
  db.prepare(`INSERT INTO statement_links (transaction_id, product_ids, evidence) VALUES (?, ?, ?)
    ON CONFLICT(transaction_id) DO UPDATE SET product_ids = excluded.product_ids, evidence = excluded.evidence`)
    .run(id, JSON.stringify(productIds), note);
  return json(res, 200, { link: { products: productIds, evidence: note } });
}

async function createOrder(req, res) {
  if (limited(req, 'order', 8, 15 * 60_000)) throw invalid('Забагато заявок. Спробуйте трохи згодом.', 429);
  const data = await body(req);
  const name = field(data, 'name', 2, 80);
  const phone = field(data, 'phone', 9, 24);
  if (!/^(?:\+38)?[\s(]*0[\d() -]+$/.test(phone) || !/^(?:38)?0\d{9}$/.test(phone.replace(/\D/g, ''))) throw invalid('Вкажіть український номер телефону.');
  const city = field(data, 'city', 2, 90);
  const branch = field(data, 'branch', 1, 150);
  if (!Array.isArray(data.items) || !data.items.length || data.items.length > catalog.length) throw invalid('Додайте товари до кошика.');
  const unique = new Set();
  const items = data.items.map(item => {
    const product = products.get(item?.id);
    if (!product || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10 || unique.has(product.id)) throw invalid('Перевірте товари й кількість у кошику.');
    unique.add(product.id);
    return { id: product.id, name: product.name, quantity: item.quantity, price: product.price };
  });
  const total = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const id = 'НС-' + randomBytes(6).toString('hex').toUpperCase();
  const token = randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO orders (id, receipt, created, customer, items, total) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, receiptHash(token), new Date().toISOString(), JSON.stringify({ name, phone, city, branch }), JSON.stringify(items), total);
  json(res, 201, { id, token });
}

async function admin(req, res, pathname) {
  if (pathname === '/api/admin/session' && req.method === 'POST') {
    if (limited(req, 'login', 8, 15 * 60_000)) throw invalid('Забагато спроб. Спробуйте пізніше.', 429);
    if (!password) throw invalid('Панель ще не налаштована. Додайте ADMIN_PASSWORD у Railway.', 503);
    if (password.length < minimumPasswordLength) throw invalid(`Пароль у Railway має містити щонайменше ${minimumPasswordLength} символів.`, 503);
    const data = await body(req);
    if (typeof data.password !== 'string' || !equal(data.password, password)) throw invalid('Невірний пароль.', 401);
    const value = `${Date.now() + 28_800_000}.${randomBytes(16).toString('hex')}`;
    res.setHeader('Set-Cookie', cookie(req, `${value}.${signature(value)}`, 28_800));
    return json(res, 200, { ok: true });
  }
  if (!isAdmin(req)) throw invalid('Увійдіть у панель.', 401);
  if (pathname === '/api/admin/session' && req.method === 'DELETE') {
    res.setHeader('Set-Cookie', cookie(req, '', 0));
    return json(res, 200, { ok: true });
  }
  if (pathname === '/api/admin/statement' && req.method === 'GET') return json(res, 200, statementView());
  if (pathname === '/api/admin/statement' && req.method === 'PATCH') return await updateStatementLink(req, res);
  if (pathname === '/api/admin/orders' && req.method === 'GET') {
    const rows = db.prepare('SELECT id, created, customer, items, total, status FROM orders ORDER BY created DESC').all();
    return json(res, 200, rows.map(row => ({ ...row, customer: JSON.parse(row.customer), items: JSON.parse(row.items) })));
  }
  if (pathname === '/api/admin/orders' && req.method === 'PATCH') {
    const { id, status } = await body(req);
    if (typeof id !== 'string' || !states.includes(status)) throw invalid('Невірний статус заявки.');
    if (status === 'approved' && !configuredCard) throw invalid('Спочатку додайте платіжні реквізити.');
    const result = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id);
    if (!result.changes) throw invalid('Заявку не знайдено.', 404);
    return json(res, 200, { status });
  }
  throw invalid('Сторінку не знайдено.', 404);
}

createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const imagePolicy = req.url?.startsWith('/keruvannia') || req.url?.startsWith('/admin.html') ? '' : imageSources.join(' ');
  res.setHeader('Content-Security-Policy', `default-src 'self'; img-src 'self' ${imagePolicy}; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`);
  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    const origin = req.headers.origin;
    if (!['GET', 'HEAD'].includes(req.method) && origin && ![`https://${req.headers.host}`, `http://${req.headers.host}`].includes(origin)) throw invalid('Недозволене джерело запиту.', 403);
    if (pathname === '/health' && req.method === 'GET') {
      db.prepare('SELECT 1').get();
      return json(res, 200, { ok: true });
    }
    if (pathname === '/api/catalog' && req.method === 'GET') return json(res, 200, catalog);
    if (pathname === '/api/orders' && req.method === 'POST') return await createOrder(req, res);
    if (pathname === '/api/receipt' && req.method === 'GET') {
      const token = (req.headers.authorization || '').slice(7);
      if (!/^[\w-]{32}$/.test(token)) throw invalid('Заявку не знайдено.', 404);
      const row = db.prepare('SELECT id, items, total, status FROM orders WHERE receipt = ?').get(receiptHash(token));
      if (!row) throw invalid('Заявку не знайдено.', 404);
      return json(res, 200, { ...row, items: JSON.parse(row.items), card: row.status === 'approved' ? configuredCard : null });
    }
    if (pathname.startsWith('/api/admin/')) return await admin(req, res, pathname);
    const match = Object.hasOwn(pages, pathname) ? pages[pathname] : pathname;
    const asset = staticFiles.get(match);
    if (asset && ['GET', 'HEAD'].includes(req.method)) {
      const bytes = readFileSync(join(root, 'public', asset.file));
      res.writeHead(200, {
        'Content-Type': asset.type,
        'Content-Length': bytes.length,
        'Cache-Control': match.startsWith('/assets/') ? 'public, max-age=86400' : 'no-cache'
      });
      return res.end(req.method === 'HEAD' ? undefined : bytes);
    }
    throw invalid('Сторінку не знайдено.', 404);
  } catch (error) {
    if (!error.status) console.error(error);
    if (!res.headersSent) json(res, error.status || 500, { error: error.status ? error.message : 'Спробуйте ще раз трохи згодом.' });
  }
}).listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log(`НА СВОЄМУ · http://localhost:${process.env.PORT || 3000}`));
