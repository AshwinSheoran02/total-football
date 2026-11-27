import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'fs';

const res = await build({
  entryPoints: ['src/main.js'], bundle: true, format: 'iife', minify: true, write: false, target: 'es2020', legalComments: 'none',
});
let js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const tpl = readFileSync('src/index.template.html', 'utf8');
const html = tpl.replace('/*BUNDLE*/', () => js);
writeFileSync('dist/index.html', html);
writeFileSync('index.html', html);
console.log('dist/index.html', (html.length / 1024).toFixed(0) + ' KB');
