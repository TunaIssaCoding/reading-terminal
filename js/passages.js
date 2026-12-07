// Store each relationship once. Both passages read the same explanation.
export function setupPassages(ctx) {
  const {data, pane} = ctx;
  const same = (a,b) => a.slug===b.slug && a.id===b.id;
  const other = (edge,point) => same(edge.a,point) ? edge.b : same(edge.b,point) ? edge.a : null;
  function node(tag,label,cls) {
    const el=document.createElement(tag);
    if(label) el.textContent=label;
    if(cls) el.className=cls;
    return el;
  }
  function button(label,action,cls) {
    const el=node('button',label,cls);
    el.type='button';el.onclick=action;return el;
  }
  const dialog=node('dialog',null,'passage-picker');
  dialog.setAttribute('aria-label','Connect passages');
  document.body.append(dialog);
  const title = slug => ctx.getItems().find(i=>i.slug===slug)?.title || slug;
  async function choose(from,quote) {
    const notes=await ctx.getAllNotes();
    const choices=Object.entries(notes).flatMap(([slug,n])=>(n.highlights||[])
      .filter(h=>!h.deleted).map(h=>({point:{slug,id:h.id},quote:h.quote,title:title(slug)})))
      .filter(c=>!same(c.point,from) && !data.connections.some(e=>same(other(e,from)||{},c.point)));
    const search=node('input');search.type='search';search.placeholder='Search titles or highlighted words';
    search.setAttribute('aria-label',search.placeholder);
    const results=node('div',null,'passage-results');
    const heading=node('h2','Connect passages');
    const cancel=button('Close',()=>dialog.close());
    const header=node('header');header.append(heading,cancel);
    function select(c){
      const reason=node('textarea');reason.placeholder='What connects these passages? (optional)';
      reason.setAttribute('aria-label',reason.placeholder);
      const save=button('Connect',()=>{
        data.connections.push({a:from,b:c.point,reason:reason.value.trim()});
        ctx.persist();dialog.close();ctx.notify('Connected in both articles.');
      },'primary');
      const actions=node('footer');actions.append(button('Back',list),save);
      dialog.replaceChildren(header,node('blockquote',quote),node('small',c.title),node('blockquote',c.quote),reason,actions);
      reason.focus();
    }
    function filter(){
      results.replaceChildren();
      for(const c of choices.filter(c=>(c.title+' '+c.quote).toLowerCase().includes(search.value.trim().toLowerCase()))){
        const row=button('',()=>select(c));row.append(node('small',c.title),node('span',c.quote));results.append(row);
      }
      if(!results.children.length)results.append(node('p',choices.length?'No matching passages.':'Highlight another passage to connect it here.'));
    }
    function list(){dialog.replaceChildren(header,node('blockquote',quote),search,results);filter();search.focus();}
    search.oninput=filter;list();dialog.showModal();search.focus();
  }
  let generation=0;
  async function render(){
    const slug=ctx.getActive()?.slug, version=++generation;
    if(!slug)return;
    const notes=await ctx.getAllNotes();
    if(version!==generation)return;
    for(const entry of pane.margins.querySelectorAll('.margin-note')){
      const point={slug,id:entry.dataset.highlightId};
      const quote=entry.querySelector('.margin-quote-jump').textContent;
      const box=node('div',null,'passage-links');
      box.append(button('＋ Connect passage',()=>choose(point,quote),'connect-passage'));
      for(const edge of data.connections){
        const to=other(edge,point);if(!to)continue;
        const h=notes[to.slug]?.highlights?.find(h=>!h.deleted&&h.id===to.id);
        const card=node('section');
        const jump=button('',()=>ctx.open(to.slug,to.id),'passage-jump');
        jump.append(node('small','↗  '+title(to.slug)),node('span',h?.quote||'Highlight unavailable'));
        jump.disabled=!h;
        card.append(jump);
        if(edge.reason)card.append(node('div',edge.reason,'passage-reason'));
        card.append(button('Unlink',()=>{
          data.connections=data.connections.filter(e=>e!==edge);ctx.persist();
          ctx.notify('Passages unlinked.',{undo:()=>{data.connections.push(edge);ctx.persist();}});
        },'passage-unlink'));
        box.append(card);
      }
      const old=entry.querySelector('.passage-links');
      if(old)old.replaceWith(box);else entry.append(box);
    }
  }
  new MutationObserver(render).observe(pane.margins,{childList:true});
  ctx.onArticle(render);
  document.addEventListener('previewchange',render);
}
