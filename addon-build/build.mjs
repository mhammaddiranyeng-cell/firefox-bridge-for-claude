// Bundles the SDK into one readable file for the add-on, because add-ons must bring all their code along,
// and collects the licences of what is in it.
// node build.mjs           writes ../firefox-extension/vendor/anthropic-sdk.js and LICENSES.txt
// node build.mjs --check   only checks that the files there are exactly what this build produces
import { build } from 'esbuild';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url)), vendor = fileURLToPath(new URL('../firefox-extension/vendor/', import.meta.url));
const versions = JSON.parse(readFileSync(here + 'package.json', 'utf8'));
const result = await build({
  absWorkingDir: here, entryPoints: ['entry.mjs'], bundle: true, write: false, metafile: true, format: 'esm', platform: 'browser', target: 'firefox142',
  minify: false, charset: 'utf8', legalComments: 'inline', logLevel: 'warning',
  banner: { js: `// @anthropic-ai/sdk ${versions.dependencies['@anthropic-ai/sdk']} (Apache-2.0, https://github.com/anthropics/anthropic-sdk-typescript) with its\n// dependencies, bundled but not minified by esbuild ${versions.devDependencies.esbuild}. To rebuild it, see addon-build/README.md.` },
});

const packages = new Set(Object.keys(result.metafile.inputs).map(f => /^node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(f)?.[1]).filter(Boolean));
const licences = [...packages].sort().map(name => {
  const folder = `${here}node_modules/${name}/`, about = JSON.parse(readFileSync(folder + 'package.json', 'utf8'));
  const own = readdirSync(folder).find(f => /^licen[cs]e(\.\w+)?$/i.test(f)), kept = `${here}licenses/${name}.txt`; // kept here if the package came without
  if (!own && !existsSync(kept)) throw new Error(`There is no licence text for ${name}. Put it in ${kept}.`);
  return `${'='.repeat(78)}\n${name} ${about.version} (${about.license})\n${'='.repeat(78)}\n\n${readFileSync(own ? folder + own : kept, 'utf8').trim()}\n`;
});
const files = {
  'anthropic-sdk.js': result.outputFiles[0].text,
  'LICENSES.txt': `Licences of the packages in anthropic-sdk.js. Fox Bridge itself is under the MIT licence.\n\n${licences.join('\n')}`,
};

const changed = Object.keys(files).filter(f => !existsSync(vendor + f) || readFileSync(vendor + f, 'utf8') !== files[f]);
if (process.argv.includes('--check')) {
  console.log(changed.length ? `DIFFERENT from this build: ${changed.join(', ')}` : 'The bundled files match this build.');
  process.exit(changed.length ? 1 : 0);
}
for (const f of changed) { writeFileSync(vendor + f, files[f]); console.log(`Wrote ${f} (${Math.round(files[f].length / 1024)} KB)`); }
if (!changed.length) console.log('Nothing has changed.');
