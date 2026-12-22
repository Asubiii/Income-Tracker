// The picture on the scanning screens: a line sweeps over the photo, the receipt is
// outlined, then it's enlarged and fades into the cleaned-up version being read.
import { el } from './dom.js';

const HOLD = 900; // how long the outline shows before the zoom
const ZOOM = 1100; // matches the transition in style.css
const SVG = 'http://www.w3.org/2000/svg';

export function emptyCanvases(node) {
  node.querySelectorAll('canvas').forEach(canvas => { canvas.width = 0; canvas.height = 0; });
}

export function scanViewer() {
  const node = el('div', { className: 'viewer', 'aria-hidden': 'true', hidden: true });
  let layer;
  let size;
  let turn = 0; // goes up with each photo, so an old photo's timers do nothing

  const later = (ms, work) => {
    const mine = turn;
    setTimeout(() => { if (mine === turn && node.isConnected) work(); }, ms);
  };

  function showPhoto(photo) {
    turn += 1;
    emptyCanvases(node);
    node.hidden = false;
    node.className = 'viewer';
    const shape = photo.width / photo.height;
    const height = Math.min(window.innerHeight * 0.6, node.parentNode.clientWidth / shape);
    size = { width: Math.round(height * shape), height: Math.round(height) };
    node.style.width = `${size.width}px`;
    node.style.height = `${size.height}px`;
    node.style.setProperty('--height', `${size.height}px`);
    layer = el('div', { className: 'layer' }, photo);
    node.replaceChildren(layer, el('div', { className: 'beam' }));
  }

  // "outline" holds the corners along the paper's edge, as parts of the photo from 0 to 1.
  function showPaper(clean, outline) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 1 1');
    svg.setAttribute('preserveAspectRatio', 'none');
    const edge = `M${outline.map(point => point.map(n => n.toFixed(4)).join(' ')).join('L')}Z`;
    [['shade', `M0 0H1V1H0Z${edge}`], ['edge', edge]].forEach(([name, d]) => {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('class', name);
      path.setAttribute('d', d);
      svg.append(path);
    });
    layer.append(svg);

    const left = Math.min(...outline.map(p => p[0]));
    const right = Math.max(...outline.map(p => p[0]));
    const top = Math.min(...outline.map(p => p[1]));
    const scale = 1 / (right - left);
    clean.className = 'clean';
    layer.after(clean);
    later(HOLD, () => {
      layer.style.transform =
        `translate(${-left * scale * size.width}px, ${-top * scale * size.height}px) scale(${scale})`;
    });
    later(HOLD + ZOOM, () => node.classList.add('clear'));
  }

  return {
    node,
    show({ photo, clean, outline }) {
      if (photo) showPhoto(photo);
      if (clean) showPaper(clean, outline);
    },
  };
}
