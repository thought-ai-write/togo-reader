import {build} from 'esbuild';
await build({entryPoints:['src/import-libraries.mjs','src/docx-worker.mjs'],outdir:'public/vendor/imports',entryNames:'[name]',outExtension:{'.js':'.mjs'},bundle:true,format:'esm',platform:'browser',target:['es2022'],minify:true,legalComments:'eof'});
import {copyFile} from 'node:fs/promises';
await build({entryPoints:['src/reading-fonts.css'],outdir:'public/vendor/imports',bundle:true,minify:true,loader:{'.woff2':'file','.woff':'file'},assetNames:'fonts/[name]-[hash]',legalComments:'eof'});
await copyFile('node_modules/@fontsource-variable/literata/LICENSE','public/vendor/imports/Literata-LICENSE.txt');
