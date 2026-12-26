// Keep dev modules directly testable. Only local, single-line named imports and
// named declarations are allowed. Fail the build on any other module syntax.
import { readFileSync, writeFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').trimEnd();
const parts = [];
const included = new Set();
function include(file) {
  if (included.has(file)) return;
  included.add(file);
  const source = read('src/' + file)
    .replace(/^import \{ [\w, ]+ \} from '\.\/([\w-]+\.js)';\n/gm, (_, name) => { include(name); return ''; })
    .replace(/^export (?=(?:async )?(?:function|class|const) )/gm, '');
  if (/^\s*(?:export|import)\b|<\/script/i.test(source)) throw Error('Unsupported syntax in ' + file);
  parts.push('// ' + file + '\n' + source.trim());
}
include('main.js');
const js = `(() => {\n'use strict';\n\n${parts.join('\n\n')}\n})();`;
new Function(js); // Syntax and name collisions at build time only. Never run the application here.
const result = read('src/page.html')
  .replace('<!-- common -->', () => read('styles.css').split('/* Portal */')[0].trimEnd())
  .replace('<!-- css -->', () => read('src/app.css'))
  .replace('<!-- manual -->', () => read('src/manual.html'))
  .replace('<!-- js -->', () => js) + '\n';
if (process.argv.includes('--check')) {
  if (read('app.html') + '\n' !== result) throw Error('Run npm run build and commit app.html.');
} else writeFileSync(new URL('../app.html', import.meta.url), result);
