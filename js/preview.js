import { demoNotes, demoState, demoSummaries } from './demo.js';

export const variant = new URLSearchParams(globalThis.location?.search).get('preview');
export const preview = /^(all|base|[1-9]|10)$/.test(variant);
export const enabled = n => preview && (variant === 'all' || variant === String(n));
export const preference = key => preview ? 'preview-v1:' + variant + ':' + key : key;
const home = 'a-library-that-remembers-why';
const source = {slug:home,id:'invitation'};
const target = {slug:'the-space-between-observations',id:'demo-highlight-question'};
const stamp = '2026-06-18T09:00:00Z';
const listeners = new Set();
export function articleChanged(){ for (const fn of listeners) fn(); }
export function refresh(){ document.dispatchEvent(new Event('previewchange')); }
function seed(){
  demoNotes[home] = {long_notes:'', updated_at:stamp,links:[],hidden_links:[],deleted_highlights:{},
    highlights:[
      {id:'invitation',quote:'What brought you here? What surprised you? What might this connect to?',note:'Try keeping the question I arrived with. A month later, the answer may be the least interesting part.',para:2},
      {id:'returning',quote:'An attentive collection grows by returning.',note:'',para:4},
      {id:'unfinished',quote:'Readers could also mark a passage without explaining it immediately, leaving themselves a small signpost rather than an assignment.',note:'What makes a signpost useful six months later?',para:8}
    ].map(h=>({...h,prefix:'',suffix:'',created_at:stamp,updated_at:stamp}))};
  demoSummaries[home]=demoSummaries[home].replace(/ No personal notes[^\n]+/,'');
  demoState['demo-city']={progress:'reading',position:.36,last_opened_at:'2026-11-28T10:00:00Z'};
  demoState['demo-keeper-01'].progress='finished';
}
export async function setupPreview(api){
  seed();
  const data=JSON.parse(localStorage.getItem(preference('extras')) || 'null') || {
    history:{invitation:[{date:'2026-11-12T15:00:00Z',text:'I tried this with three essays. The most useful question was the one I still could not answer.'}]},
    revisit:[source], connections:[{a:source,b:target,reason:'Both writers use a question to preserve the reason a passage mattered.'}]
  };
  const ctx={...api,enabled,data,refresh,onArticle:fn=>listeners.add(fn),persist(){
    localStorage.setItem(preference('extras'),JSON.stringify(data));refresh();
  }};
  if([1,3,4].some(enabled)) (await import('./annotations.js')).setupAnnotations(ctx);
  if([2,7,9].some(enabled)) (await import('./flow.js')).setupFlow(ctx);
  if([5,6,8].some(enabled)) (await import('./discovery.js')).setupDiscovery(ctx);
  if(enabled(10)) (await import('./passages.js')).setupPassages(ctx);
}

// Open the relevant surface once, then leave every interaction to the reader.
export function showScene(){
  const scene=Number(new URLSearchParams(location.search).get('scene'));
  if(!scene)return;
  const find=s=>document.querySelector(s);
  const align=(selector,y)=>{
    const el=find(selector),pane=el?.closest('#reader-pane,#notes-pane');
    if(pane)pane.scrollTop+=el.getBoundingClientRect().top-pane.getBoundingClientRect().top-y;
  };
  if(scene===1)align('p.source-paragraph',175);
  if(scene===2)align('mark[data-highlight="unfinished"]',165);
  if(scene===3)align('mark[data-highlight="invitation"]',140);
  if([4,6,10].includes(scene)){
    if(matchMedia('(max-width:860px)').matches)find('#notes-toggle').click();
    align('.margin-notes-section',18);
  }
  if([5,8].includes(scene)){
    find('#library-toggle').click();
    find(scene===5?'#my-writing':'#forgotten-keepers')?.click();
  }
  if(scene===7)align(enabled(7)?'#flow-reflect':'#bot-box',245);
  if(scene===9)find('#reader-pane').scrollTop=880;
}
