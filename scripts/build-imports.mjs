import {build} from 'esbuild';
await build({entryPoints:['src/import-libraries.mjs','src/docx-worker.mjs','src/epub-import.mjs'],outdir:'public/vendor/imports',entryNames:'[name]',outExtension:{'.js':'.mjs'},bundle:true,format:'esm',platform:'browser',target:['es2022'],minify:true,legalComments:'eof'});
import {copyFile} from 'node:fs/promises';
await build({entryPoints:['src/reading-fonts.css'],outdir:'public/vendor/imports',bundle:true,minify:true,loader:{'.woff2':'file','.woff':'file'},assetNames:'fonts/[name]-[hash]',legalComments:'eof'});
await copyFile('node_modules/@fontsource-variable/literata/LICENSE','public/vendor/imports/Literata-LICENSE.txt');

// Only a publishable project key may enter public build assets. Never embed an admin secret.
import {writeFile} from 'node:fs/promises';
import {validateConfig} from '../public/sync-model.mjs';
const syncUrl=process.env.FOLIO_SUPABASE_URL||'',syncKey=process.env.FOLIO_SUPABASE_PUBLISHABLE_KEY||'';
const config=validateConfig({url:syncUrl,key:syncKey});
if((syncUrl||syncKey)&&!config)throw new Error('Invalid optional Folio cloud configuration: expected a hosted Supabase URL and publishable key.');
await writeFile('public/vendor/imports/sync-config.json',JSON.stringify(config||{})+'\n');
