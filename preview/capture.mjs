import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const browser=await chromium.launch();
const base=process.env.READING_BASE_URL||'http://127.0.0.1:8811';
async function capture(n,variant){
  const desktop=n===1;
  const page=await browser.newPage({viewport:desktop?{width:1120,height:730}:{width:390,height:730},isMobile:!desktop,hasTouch:!desktop,reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>{console.error(variant,e);errors.push(e.message)});page.on('requestfailed',r=>console.log(r.url(),r.failure()));page.setDefaultTimeout(10000);
  try{
    await page.goto(base+'/index.html?preview='+variant);
    await page.waitForSelector('mark[data-highlight="invitation"]');
    await page.evaluate(()=>document.fonts.ready);
    const click=s=>page.locator(s).first().click();
    const scroll=async(s,offset)=>page.locator(s).first().evaluate((el,y)=>{
      const pane=el.closest('#reader-pane,#notes-pane');pane.scrollTop+=el.getBoundingClientRect().top-pane.getBoundingClientRect().top-y;
    },offset);
    if(n===1){
      await scroll('p.source-paragraph',175);
      const box=await page.locator('p.source-paragraph .source-run').first().evaluate(el=>{
        const r=document.createRange();r.setStart(el.firstChild,0);r.setEnd(el.firstChild,35);return r.getClientRects()[0].toJSON();
      });
      await page.mouse.move(box.x+1,box.y+9);await page.mouse.down();await page.mouse.move(box.right-1,box.y+9,{steps:8});await page.mouse.up();
      assert.equal(await page.locator('#selection-actions').isVisible(),variant==='base');
    }
    if(n===2){await scroll('mark[data-highlight="unfinished"]',165);if(variant!=='base')await page.waitForSelector('#flow-return');}
    if(n===3)await scroll('mark[data-highlight="invitation"]',140);
    if([4,6,10].includes(n)){
      await click('#notes-toggle');
      await scroll('.margin-notes-section',18);
    }
    if([5,8].includes(n)){
      await click('#library-toggle');
      if(variant!=='base'){await click(n===5?'#my-writing':'#forgotten-keepers');await page.waitForSelector('.discovery-source');}
    }
    if(n===7)await scroll(variant==='base'?'#bot-box':'#flow-reflect',245);
    if(n===9)await page.locator('#reader-pane').evaluate(el=>el.scrollTop=880);
    await page.waitForTimeout(350);
    assert.deepEqual(errors,[]);
    await page.screenshot({path:fileURLToPath(new URL('./shots/'+n+'-'+variant+'.png',import.meta.url)),clip:desktop?{x:0,y:56,width:665,height:620}:undefined});
  }finally{await page.close()}
}
try{
  for(let n=1;n<=10;n++){
    if(process.argv.length>2&&!process.argv.slice(2).includes(String(n)))continue;
    for(const v of ['base',String(n),'all'])await capture(n,v);
    console.log('Captured',n);
  }
}finally{await browser.close()}
