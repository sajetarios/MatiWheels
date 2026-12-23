import {readFileSync,writeFileSync} from 'node:fs';
const here=new URL('./',import.meta.url);
const css=readFileSync(new URL('compact.css',here),'utf8');
const js=readFileSync(new URL('compact.js',here),'utf8');
const template=readFileSync(new URL('worker-template.mjs',here),'utf8');
writeFileSync(new URL('worker.mjs',here),template.replace('__CSS_CONTENT__',()=>JSON.stringify(css)).replace('__JS_CONTENT__',()=>JSON.stringify(js)));
