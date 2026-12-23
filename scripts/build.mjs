// Step 2 of 2: put the code, the tracks, the map and the fonts into one file, index.html.
import { readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const read = p => readFileSync(new URL('../' + p, import.meta.url));
const font = (family, weight) => {
  const id = family.toLowerCase().replaceAll(' ', '-');
  const data = read(`node_modules/@fontsource/${id}/files/${id}-latin-${weight}-normal.woff2`).toString('base64');
  return `@font-face{font-family:"${family}";font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${data})}`;
};
const js = await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', target: 'es2021', write: false, legalComments: 'inline' });
const css = [font('Barlow', 400), font('Barlow', 600), font('Barlow Semi Condensed', 600), read('src/style.css')].join('\n');
const logo = 'data:image/svg+xml;base64,' + read('media/logo.svg').toString('base64');
const html = read('src/index.html').toString().replaceAll('LOGO', logo).replace('/*CSS*/', () => css).replace('/*JS*/', () => js.outputFiles[0].text);
writeFileSync('index.html', html);
console.log(`index.html written, ${(html.length / 1e6).toFixed(1)} MB`);
