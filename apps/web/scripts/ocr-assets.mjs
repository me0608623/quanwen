import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const dir = 'public/proof-ocr';
mkdirSync(dir, { recursive: true });
const files = [
  'tesseract.js/dist/worker.min.js',
  'tesseract.js/dist/worker.min.js.LICENSE.txt',
  'tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tesseract.js-core/LICENSE',
  ...['eng', 'chi_tra'].map(
    (lang) => '@tesseract.js-data/' + lang + '/4.0.0_best_int/' + lang + '.traineddata.gz',
  ),
];
for (const file of files) copyFileSync(join('node_modules', file), join(dir, file.split('/').pop()));
