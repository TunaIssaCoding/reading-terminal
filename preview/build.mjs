// Produce one portable review with the actual app and captured comparisons.
import {build} from 'esbuild';
import {readFile,writeFile,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const path=s=>fileURLToPath(new URL(s,import.meta.url));
const read=s=>readFile(path(s),'utf8');
const assets={};
for(const file of await readdir(path('shots/'))){
  if(file.endsWith('.png'))assets[file.slice(0,-4)]='data:image/png;base64,'+(await readFile(path('shots/'+file))).toString('base64');
}
const result=await build({entryPoints:[path('../js/app.js')],bundle:true,format:'esm',write:false,minify:true,target:'es2022'});
let app=await read('../index.html');
app=app.replace(/<meta http-equiv="Content-Security-Policy".*?>/,'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; form-action \'none\'">').replace(/<link rel="(?:icon|manifest)".*?>/g,'');
for(const [,file] of app.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)){
 const css=await read('../'+file);app=app.replace('<link rel="stylesheet" href="'+file+'">',()=>'<style>'+css+'</style>');
}
app=app.replace('<script type="module" src="js/app.js"></script>',()=>'<script type="module">'+result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script>');
const payload=Buffer.from(app).toString('base64');
const gallery=(await read('index.html')).replace("const assets=null,app='../index.html';","const assets="+JSON.stringify(assets)+",app=location.href;")
 .replace('</body>',()=>'<script>addEventListener("DOMContentLoaded",()=>{if(new URLSearchParams(location.search).has("preview")){const html=new TextDecoder().decode(Uint8Array.from(atob("'+payload+'"),c=>c.charCodeAt(0)));document.open();document.write(html);document.close()}},{once:true})</script></body>');
await writeFile(process.argv[2]||'reading-review.html',gallery);
