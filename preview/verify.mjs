import {chromium,webkit} from 'playwright';
import assert from 'node:assert/strict';
const engine=process.argv[2]==='webkit'?webkit:chromium;
const b=await engine.launch();try{
const p=await b.newPage({viewport:{width:1320,height:960}});p.setDefaultTimeout(6500);
const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,160))});
await p.goto(new URL('./Reading-Terminal.html',import.meta.url).href);

const f=p.frameLocator('iframe');
for(const n of [0,1,2,3,4,5,6,7,8,9,10,-1]){
 if(n>0)await p.locator('nav button').nth(n-1).click();
 await p.click(n===0?'#all':n<0?'#old':'#try');
 await f.locator('mark[data-highlight="invitation"]').first().waitFor({state:'attached'});
 const sel=['.connect-passage','.source-paragraph','#flow-return','[data-annotation-mode]','.margin-note .thought-add','.discovery[open]','.margin-note .revisit-toggle','#flow-reflect','.discovery[open]','body.flow-quiet','.connect-passage'];
 if(n>=0)await f.locator(sel[n]).first().waitFor({state:n===3?'attached':'visible'});
 if(n===0){
   await f.locator('.connect-passage').first().click();
   await f.locator('.passage-results button').first().click();
   await f.locator('.passage-picker textarea').fill('These two ideas belong together.');
   await f.locator('.passage-picker .primary').click();
   await f.getByText('These two ideas belong together.').first().waitFor();
   await f.locator('.passage-jump').first().click();
   await f.locator('mark[data-highlight="demo-highlight-question"]').first().waitFor();
   await f.locator('.passage-jump').first().waitFor();
 }
 const controls=['.silent-highlights','#flow-return','#annotation-picker','.thought-add','#my-writing','.revisit-toggle','#flow-reflect','#forgotten-keepers','body.flow-enabled','.connect-passage'];
 for(const [i,selector] of controls.entries()){
   const el=f.locator(selector).first();
   const active=await el.count() && !(await el.evaluate(e=>e.hidden));
   if(i===1||i===6)continue; // The return button only appears during a detour.
   assert.equal(Boolean(active),n===0||n===i+1,selector+' in variant '+n);
 }
 if(n<0)assert.equal(await f.locator('.connect-passage,.thought-add,.revisit-toggle,#flow-reflect').count(),0);
 assert.deepEqual(errors,[]);console.log(engine.name(),n,'OK');await p.click('#back');
}
}finally{await b.close()}
