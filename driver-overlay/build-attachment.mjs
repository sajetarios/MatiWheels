import {readFileSync,writeFileSync} from 'node:fs';
const here=new URL('./',import.meta.url);
const read=name=>readFileSync(new URL(name,here),'utf8');
writeFileSync(new URL('driver-compact-adapter.js',here),read('attach-to-hotfix-template.mjs').replace('__CSS_CONTENT__',()=>JSON.stringify(read('compact.css'))).replace('__JS_CONTENT__',()=>JSON.stringify(read('compact.js'))));
