import {build} from 'esbuild';
await build({entryPoints:['src/import-libraries.mjs','src/docx-worker.mjs'],outdir:'public/vendor/imports',entryNames:'[name]',outExtension:{'.js':'.mjs'},bundle:true,format:'esm',platform:'browser',target:['es2022'],minify:true,legalComments:'eof'});
