// Finds the receipt in a photo, straightens it, and evens out the lighting so the
// text can be read. Works on plain pixel arrays, so it runs in a page or in a test.

const MASK_WIDTH = 360;
const OUT_WIDTH = 1100;

export function straighten({ data, width, height }) {
  const gray = toGray(data, width * height);
  const paper = findPaper(gray, width, height);
  const flat = unwarp(gray, width, height, paper || wholePhoto(width, height));
  evenLight(flat);
  return { ...levelLines(flat), outline: paper && outlineOf(paper, width, height) };
}

// Points down the paper's right edge and back up its left, as parts of the photo.
function outlineOf({ step, top, bottom, leftAt, rightAt }, width, height) {
  const rows = Array.from({ length: 25 }, (_, i) => Math.round(top + ((bottom - top) * i) / 24));
  const point = edge => y => [Math.min(1, (edge[y] * step) / width), Math.min(1, ((y + 0.5) * step) / height)];
  return [...rows.map(point(rightAt)), ...rows.reverse().map(point(leftAt))];
}

function toGray(rgba, count) {
  const gray = new Uint8ClampedArray(count);
  for (let i = 0, p = 0; i < count; i++, p += 4) {
    gray[i] = 0.3 * rgba[p] + 0.59 * rgba[p + 1] + 0.11 * rgba[p + 2];
  }
  return gray;
}

function shrink(gray, width, height, step) {
  const w = Math.floor(width / step);
  const h = Math.floor(height / step);
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Brightest pixels win, so thin printing doesn't cut the paper apart.
      let max = 0;
      let sum = 0;
      for (let dy = 0; dy < step; dy++) {
        for (let dx = 0; dx < step; dx++) {
          const v = gray[(y * step + dy) * width + x * step + dx];
          sum += v;
          if (v > max) max = v;
        }
      }
      out[y * w + x] = (max + sum / (step * step)) / 2;
    }
  }
  return { data: out, w, h };
}

function otsu(values) {
  const hist = new Array(256).fill(0);
  values.forEach(v => hist[v]++);
  const total = values.length;
  const sumAll = hist.reduce((s, n, v) => s + n * v, 0);
  let best = 0;
  let threshold = 128;
  let below = 0;
  let sumBelow = 0;
  for (let v = 0; v < 256; v++) {
    below += hist[v];
    sumBelow += v * hist[v];
    if (!below || below === total) continue;
    const gap = sumBelow / below - (sumAll - sumBelow) / (total - below);
    const spread = below * (total - below) * gap * gap;
    if (spread > best) { best = spread; threshold = v; }
  }
  return threshold;
}

function wholePhoto(width, height) {
  return {
    step: 1, top: 0, bottom: height - 1, typical: width,
    leftAt: new Array(height).fill(0), rightAt: new Array(height).fill(width - 1),
  };
}

// Returns straight-ish left and right paper edges as x = f(y), or null.
function findPaper(gray, width, height) {
  const step = Math.max(1, Math.round(width / MASK_WIDTH));
  const { data, w, h } = shrink(gray, width, height, step);
  const threshold = otsu(data);
  const seen = new Uint8Array(w * h);
  let paper = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || data[start] <= threshold) continue;
    const blob = [start];
    seen[start] = 1;
    for (let i = 0; i < blob.length; i++) {
      const at = blob[i];
      const x = at % w;
      for (const next of [x > 0 && at - 1, x < w - 1 && at + 1, at - w, at + w]) {
        if (next === false || next < 0 || next >= w * h) continue;
        if (seen[next] || data[next] <= threshold) continue;
        seen[next] = 1;
        blob.push(next);
      }
    }
    if (blob.length > paper.length) paper = blob;
  }
  if (paper.length < w * h * 0.05) return null;

  const left = new Array(h).fill(Infinity);
  const right = new Array(h).fill(-1);
  const inPaper = new Uint8Array(w * h);
  paper.forEach(at => { inPaper[at] = 1; });
  for (let y = 0; y < h; y++) {
    // The longest run on the row, so a finger or a bright spot is ignored.
    let from = -1;
    for (let x = 0; x <= w; x++) {
      const on = x < w && inPaper[y * w + x];
      if (on && from < 0) from = x;
      if (!on && from >= 0) {
        if (x - from > right[y] - left[y] || right[y] < 0) { left[y] = from; right[y] = x; }
        from = -1;
      }
    }
  }
  const rows = [];
  for (let y = 0; y < h; y++) if (right[y] > 0) rows.push(y);
  const widths = rows.map(y => right[y] - left[y]).sort((a, b) => a - b);
  const typical = widths[widths.length >> 1];
  const paperWide = rows.filter(y => Math.abs(right[y] - left[y] - typical) < typical * 0.3);
  // A hand holding the receipt can be as bright and as wide as the paper. Its rows sit off
  // to one side of the rows around them.
  const middle = values => values.slice().sort((a, b) => a - b)[values.length >> 1];
  const good = paperWide.filter(y => {
    const around = paperWide.filter(g => Math.abs(g - y) <= typical * 0.6);
    return [left, right].every(side =>
      Math.abs(side[y] - middle(around.map(g => side[g]))) < typical * 0.15);
  });
  // A receipt is much taller than wide. Anything else is read as the whole photo.
  if (good.length < typical * 1.5 || typical > w * 0.95) return null;

  // Smoothing is relative to the paper's width, so close-up photos get as much of it.
  const reach = Math.max(8, Math.round(typical * 0.07));
  const top = good[0];
  const bottom = good[good.length - 1];
  const edge = side => {
    // Rows that were left out are filled in along a straight line between their neighbors.
    const filled = [];
    let next = 0;
    for (let y = 0; y < h; y++) {
      while (next < good.length - 1 && good[next] < y) next++;
      const above = good[Math.max(0, next - 1)];
      const below = good[next];
      const share = Math.min(Math.max((y - above) / (below - above || 1), 0), 1);
      filled.push(side[above] + (side[below] - side[above]) * share);
    }
    return filled.map((_, y) => middle(filled.slice(Math.max(0, y - reach), y + reach + 1)));
  };
  const leftAt = edge(left);
  const rightAt = edge(right);
  return { step, top, bottom, leftAt: average(leftAt, reach), rightAt: average(rightAt, reach), typical };
}

function average(values, radius) {
  return values.map((_, i) => {
    const near = values.slice(Math.max(0, i - radius), i + radius + 1);
    return near.reduce((sum, v) => sum + v, 0) / near.length;
  });
}

function unwarp(gray, width, height, { step, top, bottom, leftAt, rightAt, typical }) {
  const scale = OUT_WIDTH / (typical * step);
  const outH = Math.round((bottom - top + 1) * step * scale);
  const out = new Uint8ClampedArray(OUT_WIDTH * outH);
  const at = (edge, y) => {
    const f = Math.min(Math.max(y / step - 0.5, 0), edge.length - 1);
    const i = Math.floor(f);
    const j = Math.min(i + 1, edge.length - 1);
    return (edge[i] + (edge[j] - edge[i]) * (f - i)) * step;
  };
  for (let oy = 0; oy < outH; oy++) {
    const rowY = top * step + oy / scale;
    const l = at(leftAt, rowY);
    const r = at(rightAt, rowY);
    for (let ox = 0; ox < OUT_WIDTH; ox++) {
      const u = ox / OUT_WIDTH;
      const sx = l + (r - l) * u;
      const sy = rowY;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) { out[oy * OUT_WIDTH + ox] = 255; continue; }
      const fx = sx - x0;
      const fy = sy - y0;
      const p = y0 * width + x0;
      out[oy * OUT_WIDTH + ox] =
        (gray[p] * (1 - fx) + gray[p + 1] * fx) * (1 - fy) +
        (gray[p + width] * (1 - fx) + gray[p + width + 1] * fx) * fy;
    }
  }
  return { data: out, width: OUT_WIDTH, height: outH };
}

// Divides each pixel by the average brightness around it, which removes shadows.
function evenLight({ data, width, height }) {
  const radius = 24;
  const sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += data[y * width + x];
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + row;
    }
  }
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const w = width + 1;
      const mean = (sums[y1 * w + x1] - sums[y0 * w + x1] - sums[y1 * w + x0] + sums[y0 * w + x0]) /
        ((y1 - y0) * (x1 - x0));
      const ratio = data[y * width + x] / (mean || 1);
      data[y * width + x] = Math.min(255, Math.max(0, (ratio - 0.45) * 460));
    }
  }
}

// Text on a tilted or curled receipt slopes. This measures the slope band by band
// (level text gives the sharpest dark and light rows) and shifts it back to level.
function levelLines({ data, width, height }) {
  const cell = 4;
  const w = Math.floor(width / cell);
  const h = Math.floor(height / cell);
  const ink = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let dy = 0; dy < cell; dy++) {
        for (let dx = 0; dx < cell; dx++) sum += 255 - data[(y * cell + dy) * width + x * cell + dx];
      }
      ink[y * w + x] = sum;
    }
  }
  // How well each slope fits each band, from 0 (no better than average) to 1 (its best).
  const margin = Math.round(w * 0.06);
  const band = Math.round(w * 0.5);
  const hop = Math.round(band / 2);
  const slopes = Array.from({ length: 61 }, (_, i) => (i - 30) / 100);
  const fits = [];
  for (let top = 0; top === 0 || top + band <= h; top += hop) {
    const bandHeight = Math.min(band, h - top);
    const scores = slopes.map(slope => {
      const rows = new Float64Array(bandHeight);
      for (let y = 0; y < bandHeight; y++) {
        for (let x = margin; x < w - margin; x += 2) {
          const sy = Math.round(top + y + (x - w / 2) * slope);
          if (sy >= 0 && sy < h) rows[y] += ink[sy * w + x];
        }
      }
      let score = 0;
      for (let y = 1; y < bandHeight; y++) score += (rows[y] - rows[y - 1]) ** 2;
      return score;
    });
    const usual = scores.reduce((sum, v) => sum + v, 0) / scores.length;
    const best = Math.max(...scores);
    fits.push(scores.map(v => (best > usual ? Math.max(0, v - usual) / (best - usual) : 0)));
  }
  const steady = average(steadiest(fits, slopes), 1);

  const out = new Uint8ClampedArray(width * height).fill(255);
  for (let y = 0; y < height; y++) {
    const f = Math.min(Math.max((y / cell - band / 2) / hop, 0), steady.length - 1);
    const i = Math.floor(f);
    const next = steady[Math.min(i + 1, steady.length - 1)];
    const slope = steady[i] + (next - steady[i]) * (f - i);
    for (let x = 0; x < width; x++) {
      const sy = y + (x - width / 2) * slope;
      const y0 = Math.floor(sy);
      if (y0 < 0 || y0 >= height - 1) continue;
      const fy = sy - y0;
      out[y * width + x] = data[y0 * width + x] * (1 - fy) + data[(y0 + 1) * width + x] * fy;
    }
  }
  return { data: out, width, height };
}

// The best slope for every band when a sudden change from one band to the next counts
// against it. Paper bends gradually, so a crease or shadow can't throw off its band.
function steadiest(fits, slopes) {
  const COST = 12; // per unit of slope: a jump of 0.08 costs about one band's best fit
  let totals = fits[0];
  const cameFrom = [];
  for (const fit of fits.slice(1)) {
    const from = [];
    totals = fit.map((value, i) => {
      let best = 0;
      const total = j => totals[j] - COST * Math.abs(slopes[i] - slopes[j]);
      for (let j = 1; j < slopes.length; j++) if (total(j) > total(best)) best = j;
      from.push(best);
      return total(best) + value;
    });
    cameFrom.push(from);
  }
  let at = totals.indexOf(Math.max(...totals));
  const path = [slopes[at]];
  for (const from of cameFrom.reverse()) {
    at = from[at];
    path.unshift(slopes[at]);
  }
  return path;
}
