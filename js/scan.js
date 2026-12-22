// Reads a receipt photo inside the browser. The photo is never uploaded or saved.
import { straighten } from './straighten.js';
import { parseReceipt, isComplete } from './parse.js';
import { today } from './pay.js';

const VENDOR = new URL('../vendor/tesseract/', import.meta.url).href;
const MAX_PIXELS = 8_000_000; // iPhones refuse canvases much bigger than this
const PASSES = [
  { mode: '6', width: 700 },
  { mode: '4', width: 1100 },
  { mode: '6', width: 1100 },
  { mode: '4', width: 700 },
];

const SCANS_PER_READER = 4; // then a fresh one, to give back the memory it has built up

let reader;
let scans = 0;
function getReader() {
  reader ??= import('../vendor/tesseract/tesseract.esm.min.js')
    .then(({ default: Tesseract }) => Tesseract.createWorker('eng', 1, {
      workerPath: `${VENDOR}worker.min.js`,
      corePath: VENDOR,
      langPath: VENDOR,
      workerBlobURL: false,
    }))
    .catch(error => { reader = undefined; throw error; });
  return reader;
}

async function freshReader() {
  if (reader && scans >= SCANS_PER_READER) {
    const old = reader;
    reader = undefined;
    scans = 0;
    await old.then(worker => worker.terminate()).catch(() => {});
  }
  return getReader();
}

const pause = ms => new Promise(done => setTimeout(done, ms));

// iPhones give all canvases together a fixed amount of memory and are slow to take it
// back. Past the limit they silently hand out blank ones, which used to leave gaps when
// several receipts were read in a row. So every canvas is checked, and emptied after use.
async function draw(width, height, paint) {
  for (let tries = 0; tries < 4; tries++) {
    if (tries) await pause(1000);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context) {
      paint(context);
      if (context.getImageData(width >> 1, height >> 1, 1, 1).data[3] > 0) return canvas;
    }
    release(canvas);
  }
  throw new Error('Your phone ran low on memory. Close other apps and scan this one again.');
}

function release(canvas) {
  canvas.width = 0;
  canvas.height = 0;
}

async function loadPixels(file) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode().catch(() => {
      throw new Error('That file isn’t a photo this browser can open.');
    });
    const shrink = Math.min(1, Math.sqrt(MAX_PIXELS / (image.naturalWidth * image.naturalHeight)));
    const width = Math.round(image.naturalWidth * shrink);
    const height = Math.round(image.naturalHeight * shrink);
    const canvas = await draw(width, height, context => context.drawImage(image, 0, 0, width, height));
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height);
    const preview = await resize(canvas, Math.min(700, width));
    release(canvas);
    return { pixels, preview };
  } finally {
    image.src = '';
    URL.revokeObjectURL(url);
  }
}

function toCanvas({ data, width, height }) {
  const pixels = new ImageData(width, height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) {
    pixels.data[p] = pixels.data[p + 1] = pixels.data[p + 2] = data[i];
    pixels.data[p + 3] = 255;
  }
  return draw(width, height, context => context.putImageData(pixels, 0, 0));
}

function resize(source, width) {
  const height = Math.round((source.height * width) / source.width);
  return draw(width, height, context => {
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, width, height);
  });
}

// "onProgress" gets a line of text and, along the way, small pictures to show with it:
// { photo } and then { clean, outline }. The screen showing them empties them afterwards.
export async function scanReceipt(file, onProgress) {
  onProgress('Finding the receipt');
  const loading = freshReader();
  loading.catch(() => {}); // reported by the await below
  const { pixels, preview } = await loadPixels(file);
  onProgress('Finding the receipt', { photo: preview });
  await pause(60); // lets the photo appear before the heavy work
  const straight = straighten(pixels);
  const flat = await toCanvas(straight);
  if (straight.outline) {
    onProgress('Finding the receipt', { clean: await resize(flat, 700), outline: straight.outline });
  }

  onProgress('Getting ready. The first time takes longer.');
  let worker;
  try {
    worker = await loading;
  } catch {
    throw new Error('The receipt reader didn’t load. Check your connection and try again.');
  }

  scans += 1;
  try {
    const texts = [];
    let result;
    for (const [i, pass] of PASSES.entries()) {
      onProgress(i ? 'Double-checking the numbers' : 'Reading the numbers');
      await worker.setParameters({
        tessedit_pageseg_mode: pass.mode,
        preserve_interword_spaces: '1',
        user_defined_dpi: '200',
      });
      const page = await resize(flat, pass.width);
      const { data } = await worker.recognize(page);
      release(page);
      texts.push(data.text);
      result = parseReceipt(texts, today());
      if (i > 0 && isComplete(result)) break;
    }
    const small = await resize(flat, 700);
    const image = await new Promise(done => small.toBlob(done, 'image/jpeg', 0.8));
    release(small);
    return { ...result, image };
  } finally {
    release(flat);
  }
}
