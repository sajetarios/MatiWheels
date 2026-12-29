import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'
import test from 'node:test'

const source=readFileSync(new URL('../web/pilot.js',import.meta.url),'utf8')
const sync=source.slice(source.indexOf('function syncPortalDock()'),source.indexOf("$('dock').addEventListener('click'"))
function setup(driver){
 const buttons=(driver?['car','chart','chat','wallet','rentals','user']:['home','clock','chat','heart','rentals','user']).map(dockKey=>{
  const attrs=new Map()
  return {dataset:{dockKey},attrs,classList:{toggle(k,v){assert.equal(k,'sel');this.selected=v}},
   setAttribute(k,v){attrs.set(k,v)},removeAttribute(k){attrs.delete(k)}}
 })
 const dock={querySelectorAll:()=>buttons,querySelector:()=>buttons.find(b=>b.attrs.get('aria-current')==='page')}
 const panel={open:false,dataset:{page:''}}
 const ctx={driver,$:id=>id==='dock'?dock:panel}
 runInNewContext(sync,ctx)
 const selected=()=>buttons.filter(b=>b.attrs.get('aria-current')==='page').map(b=>b.dataset.dockKey)
 return {buttons,panel,selected,update:ctx.syncPortalDock}
}
for(const driver of [true,false]){
 test((driver?'Driver':'Passenger')+' navigation has one semantic destination, including inserted rentals',()=>{
  const {panel,selected,update}=setup(driver)
  update()
  assert.deepEqual(selected(),[driver?'car':'home'])
  for(const [page,key] of Object.entries({profile:'user',security:'user',rentals:'rentals',messages:'chat',chat:'chat',receipt:driver?'chart':'clock'})){
   panel.open=true;panel.dataset.page=page;update()
   assert.deepEqual(selected(),[key])
  }
  panel.open=false;update()
  assert.deepEqual(selected(),[driver?'car':'home'])
 })
}
