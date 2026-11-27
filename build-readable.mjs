// Readable single-file build for editing: game code unminified, three.js r170 loaded from a CDN via an import map.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'fs';
const cdn = process.argv[2] || 'https://cdn.jsdelivr.net/npm/three@0.170.0/';
const res = await build({
  entryPoints: ['src/main.js'], bundle: true, format: 'esm', minify: false, write: false, target: 'es2020',
  external: ['three', 'three/*'], legalComments: 'inline', charset: 'utf8',
});
const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const map = `<script type="importmap">\n{ "imports": { "three": "${cdn}build/three.module.js", "three/examples/jsm/": "${cdn}examples/jsm/" } }\n</script>\n`;
const tpl = readFileSync('src/index.template.html', 'utf8');
const html = tpl.replace('<script>/*BUNDLE*/</script>', () => map + '<script type="module">\n' + js + '\n</script>');
const out = process.argv[3] || 'dist/total-football-readable.html';
writeFileSync(out, html);
console.log(out, (html.length / 1024).toFixed(0) + ' KB', html.split('\n').length + ' lines');
