// The three-dot menu. It grows out of its button and closes with a tap outside or Escape.
import { el } from './dom.js';

export function dotsMenu(label, ...content) {
  const panel = el('div', { className: 'menu', role: 'dialog', 'aria-label': label, inert: true }, content);
  const button = el('button', {
    type: 'button', className: 'dots', 'aria-label': label, 'aria-haspopup': 'dialog', 'aria-expanded': 'false',
    onclick: () => (panel.inert ? open() : close()),
  }, el('span', {}), el('span', {}), el('span', {}));
  // Catches the tap that closes the menu, so it doesn't also press what's underneath.
  const cover = el('div', { className: 'cover', hidden: true, onclick: () => close() });
  const node = el('div', {
    className: 'dots-menu',
    onkeydown: event => { if (event.key === 'Escape' && !panel.inert) close(); },
  }, cover, button, panel);

  // Grows from the middle of the button, wherever the button is.
  function setOrigin() {
    const from = button.getBoundingClientRect();
    const area = node.getBoundingClientRect();
    const x = from.left + from.width / 2 - (area.left + panel.offsetLeft);
    const y = from.top + from.height / 2 - (area.top + panel.offsetTop);
    panel.style.transformOrigin = `${x}px ${y}px`;
  }
  function open() {
    setOrigin();
    toggle(true);
    panel.scrollTop = 0;
  }
  function close() {
    const inside = panel.contains(document.activeElement);
    toggle(false);
    if (inside) button.focus();
  }
  function toggle(on) {
    panel.inert = !on;
    cover.hidden = !on;
    node.classList.toggle('open', on);
    button.setAttribute('aria-expanded', String(on));
  }
  return node;
}

// A row with an on/off switch. The thumb squashes as it moves, but not when first shown.
export function switchRow(label, value, checked, onchange) {
  const input = el('input', {
    type: 'checkbox', className: 'switch', checked, onchange: () => {
      input.classList.add('moved');
      onchange(input.checked);
    },
  });
  input.setAttribute('role', 'switch');
  return el('label', { className: 'line choice' }, el('span', {}, label), value, input);
}
