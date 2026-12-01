export const money = value => `${new Intl.NumberFormat('uk-UA').format(value)} ₴`;
export const statuses = { new: 'Очікує підтвердження', approved: 'Підтверджено · очікує оплати', paid: 'Оплату підтверджено', cancelled: 'Скасовано' };

export function escape(text) {
  return String(text).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

export async function api(url, options = {}) {
  const { json, headers = {}, ...request } = options;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    request.body = JSON.stringify(json);
  }
  const response = await fetch(url, { ...request, headers });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Спробуйте ще раз.'), { status: response.status });
  return data;
}
