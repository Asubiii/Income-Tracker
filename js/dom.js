// Builds page elements. Text is always set as text, never as HTML.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (value === undefined || value === null || value === false) return;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== 'list') node[key] = value;
    else node.setAttribute(key, value);
  });
  node.append(...children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

export const dollars = cents =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export function toCents(text) {
  const clean = String(text).replace(/[$,\s]/g, '');
  return /^(\d+\.?\d{0,2}|\.\d{1,2})$/.test(clean) ? Math.round(Number(clean) * 100) : null;
}

const format = options => date =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...options });
export const shortDate = format({ month: 'short', day: 'numeric' });
export const dayDate = format({ weekday: 'short', month: 'short', day: 'numeric' });

export function clock(time) {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
