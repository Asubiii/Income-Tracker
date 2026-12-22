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

let reader;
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

const paint = () => new Promise(done => setTimeout(done, 30));

async function loadPixels(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const shrink = Math.min(1, Math.sqrt(MAX_PIXELS / (image.naturalWidth * image.naturalHeight)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * shrink);
    canvas.height = Math.round(image.naturalHeight * shrink);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    throw new Error('That file isn’t a photo this browser can open.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toCanvas({ data, width, height }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const pixels = new ImageData(width, height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) {
    pixels.data[p] = pixels.data[p + 1] = pixels.data[p + 2] = data[i];
    pixels.data[p + 3] = 255;
  }
  canvas.getContext('2d').putImageData(pixels, 0, 0);
  return canvas;
}

function resize(source, width) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.round((source.height * width) / source.width);
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function scanReceipt(file, onProgress) {
  onProgress('Finding the receipt in your photo');
  const loading = getReader();
  loading.catch(() => {}); // reported by the await below
  const photo = await loadPixels(file);
  await paint();
  const flat = toCanvas(straighten(photo));

  onProgress('Getting ready to read. The first time takes longer.');
  let worker;
  try {
    worker = await loading;
  } catch {
    throw new Error('The receipt reader didn’t load. Check your connection and try again.');
  }

  const texts = [];
  let result;
  for (const [i, pass] of PASSES.entries()) {
    onProgress(i ? 'Double-checking the numbers' : 'Reading the numbers');
    await worker.setParameters({
      tessedit_pageseg_mode: pass.mode,
      preserve_interword_spaces: '1',
      user_defined_dpi: '200',
    });
    const { data } = await worker.recognize(pass.width === flat.width ? flat : resize(flat, pass.width));
    texts.push(data.text);
    result = parseReceipt(texts, today());
    if (i > 0 && isComplete(result)) break;
  }
  const image = await new Promise(done => resize(flat, 700).toBlob(done, 'image/jpeg', 0.8));
  return { ...result, image };
}
