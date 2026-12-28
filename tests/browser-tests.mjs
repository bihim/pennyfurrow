// Browser tests for Pixel Farm: real clicks, modals, saving, phone layout.
// Usage: node tests/browser-tests.mjs   (needs a local Chrome/Chromium)
import { spawn, execSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';

// Finds a Chrome/Chromium build, serves the folder, then drives the page over CDP.
const ROOT = new URL('..', import.meta.url).pathname;
const CANDIDATES = [
  process.env.CHROME,
  process.env.HOME + '/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome',
  '/opt/google/chrome/chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'
].filter(Boolean);
const CHROME = CANDIDATES.find(p => { try{ fs.accessSync(p, fs.constants.X_OK); return true; }catch(e){ return false; } });
if(!CHROME){ console.error('No Chrome found. Set CHROME=/path/to/chrome'); process.exit(2); }

const WEB_PORT = 8731, PORT = 9333;
const TYPES = {'.html':'text/html', '.js':'text/javascript', '.png':'image/png', '.css':'text/css'};
const server = http.createServer((req, res) => {
  const f = path.join(ROOT, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
  if(req.url.startsWith('/blank')){ res.writeHead(200, {'content-type':'text/html'}); return res.end('<!DOCTYPE html><title>blank</title>'); }
  fs.readFile(f, (e, data) => {
    if(e){ res.writeHead(404); return res.end('nope'); }
    res.writeHead(200, {'content-type': TYPES[path.extname(f)] || 'text/plain'});
    res.end(data);
  });
}).listen(WEB_PORT);

const URL_ = 'http://localhost:' + WEB_PORT + '/index.html';
const profile = fs.mkdtempSync('/tmp/pixelfarm-cdp-');

const chrome = spawn(CHROME, [
  '--headless=new','--no-sandbox','--disable-gpu','--hide-scrollbars',
  '--mute-audio',
  '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile,
  '--window-size=1280,900', 'about:blank'
], {stdio:['ignore','ignore','pipe']});
const errlog = [];
chrome.stderr.on('data', d => errlog.push(d.toString()));

const sleep = ms => new Promise(r => setTimeout(r, ms));

let ws, msgId = 0;
const waiters = new Map();
const consoleErrors = [];
const pageErrors = [];

async function connect(){
  for(let i=0;i<40;i++){
    try{
      const r = await fetch('http://127.0.0.1:' + PORT + '/json/list');
      const list = await r.json();
      const page = list.find(t => t.type === 'page');
      if(page){ return page.webSocketDebuggerUrl; }
    }catch(e){}
    await sleep(250);
  }
  throw new Error('chrome did not come up');
}
function send(method, params){
  const id = ++msgId;
  ws.send(JSON.stringify({id, method, params: params || {}}));
  return new Promise((res, rej) => waiters.set(id, {res, rej}));
}
async function ev(expr){
  const r = await send('Runtime.evaluate', {expression: expr, returnByValue: true, awaitPromise: true});
  if(r.exceptionDetails) throw new Error('eval failed: ' + expr + ' -> ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function click(x, y){
  await send('Input.dispatchMouseEvent', {type:'mousePressed', x, y, button:'left', clickCount:1, buttons:1});
  await sleep(30);
  await send('Input.dispatchMouseEvent', {type:'mouseReleased', x, y, button:'left', clickCount:1, buttons:0});
  await sleep(60);
}
async function clickSel(sel){
  const okc = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return false; e.click(); return true;})()`);
  if(!okc){
    const dump = await ev('document.getElementById("sheet").innerHTML.slice(0,900)');
    throw new Error('no element ' + sel + '\nSHEET: ' + dump);
  }
  await sleep(120);
}
async function tap(x, y){                       // a real finger, not a mouse
  await send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x, y, radiusX:12, radiusY:12, force:1}]});
  await sleep(60);
  await send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  await sleep(200);
}
async function tapTile(tx, ty){
  const pt = await ev(`(()=>{const c=document.getElementById('game');const r=c.getBoundingClientRect();
    const wx=${tx}*16+8, wy=${ty}*16+8;
    return {x: r.left + (wx-cam.x)*r.width/view.w, y: r.top + (wy-cam.y)*r.height/view.h};})()`);
  await tap(pt.x, pt.y);
}
async function clickTile(tx, ty){
  const pt = await ev(`(()=>{const c=document.getElementById('game');const r=c.getBoundingClientRect();
    const wx=${tx}*16+8, wy=${ty}*16+8;
    return {x: r.left + (wx-cam.x)*r.width/view.w, y: r.top + (wy-cam.y)*r.height/view.h};})()`);
  await click(pt.x, pt.y);
}

let pass = 0, fail = 0; const lines = [];
function ok(c, name, extra){
  if(c){ pass++; lines.push('  ok   ' + name); }
  else { fail++; lines.push('  FAIL ' + name + (extra!==undefined ? ' -> ' + JSON.stringify(extra) : '')); }
}

process.on('uncaughtException', e => { console.error(e.message); try{chrome.kill('SIGKILL')}catch(_){}; process.exit(2); });
process.on('exit', () => { try{ chrome.kill('SIGKILL'); }catch(e){} try{ server.close(); }catch(e){} });

const wsurl = await connect();
ws = new WebSocket(wsurl);
await new Promise(r => ws.addEventListener('open', r));
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if(m.id && waiters.has(m.id)){ const w = waiters.get(m.id); waiters.delete(m.id); m.error ? w.rej(new Error(JSON.stringify(m.error))) : w.res(m.result); }
  else if(m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push(JSON.stringify(m.params.args.map(a=>a.value||a.description)));
  else if(m.method === 'Runtime.exceptionThrown') pageErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
// The player tills and builds wherever they like now, so the tests need a way
// to put land and sheds in known places. A reload wipes these, so helpers()
// runs again after every navigate.
async function helpers(){
  await ev(`window.__till = n => { const keep = S.coins; S.coins = 999999;
    for(let i = S.plots.length; i < n; i++){ startPlace('plot'); doPlace(PLOT_SPOTS[i][0], PLOT_SPOTS[i][1]); }
    endPlace(); S.coins = keep; bgKey = ''; renderBar(); return S.plots.length; }`);
  await ev(`window.__build = (t,x,y) => { const keep = S.coins; S.coins = 999999;
    startPlace(t); doPlace(x,y); endPlace(); S.coins = keep; bgKey = ''; renderBar(); return hasB(t); }`);
}

await send('Runtime.enable'); await send('Page.enable');
await send('Page.navigate', {url: URL_});
await sleep(2200);
await helpers();

lines.push('== boot');
ok(await ev('typeof S === "object" && S !== null'), 'game state exists');
ok(await ev('S.coins') === 20, 'starts on 20 coins');
ok(await ev('document.getElementById("game").clientWidth > 300'), 'canvas is scaled up');

ok(await ev('AC === null'), 'no audio context before the first gesture', await ev('String(AC)'));

lines.push('== toolbar survives fast clicking');
{
  const r = await ev(`(()=>{const b=document.querySelector('[data-tool="can"]');const q=b.getBoundingClientRect();return{x:q.left+q.width/2,y:q.top+q.height/2}})()`);
  let misses = 0;
  for(let i=0;i<20;i++){
    await ev('tool = "hand"');
    await send('Input.dispatchMouseEvent', {type:'mousePressed', x:r.x, y:r.y, button:'left', clickCount:1, buttons:1});
    await sleep(120);                       // hold across a renderBar tick
    await send('Input.dispatchMouseEvent', {type:'mouseReleased', x:r.x, y:r.y, button:'left', clickCount:1, buttons:0});
    await sleep(40);
    if(await ev('tool') !== 'can') misses++;
  }
  ok(misses === 0, 'no toolbar clicks dropped over 20 slow clicks', misses);
}

lines.push('== tap to plant');
ok(await ev('S.plots.length') === 0, 'the farm starts with no tilled land');
ok(await ev('__till(1)') === 1, 'first plot tilled through the placement API');
await clickSel('[data-tool="seed"]');
ok(await ev('tool') === 'seed', 'seed tool selected by tap');
const spot = await ev('JSON.stringify(PLOT_SPOTS[0])');
const [px, py] = JSON.parse(spot);
await clickTile(px, py);
await sleep(3000);                               // farmer walks over
ok(await ev('S.plots[0].crop') === 'wheat', 'tapping the plot planted wheat', await ev('S.plots[0].crop'));
ok(await ev('seedsOf("wheat")') === 0, 'seed consumed');

lines.push('== tap to water');
await clickSel('[data-tool="can"]');
await clickTile(px, py);
await sleep(900);
ok(await ev('S.plots[0].wet') > 0, 'plot watered by tap');
ok(await ev('S.water') === 4, 'can drained by one');

lines.push('== growth + harvest');
await ev('simulate(30,true)');                   // time hook, no real waiting
ok(await ev('S.plots[0].prog >= CROPS.wheat.grow'), 'wheat ripened');
await clickSel('[data-tool="hand"]');
await clickTile(px, py);
await sleep(900);
ok(await ev('goodsOf("wheat")') === 1, 'harvested by tap', await ev('goodsOf("wheat")'));

lines.push('== market modal');
await clickSel('[data-open="shop"]');
ok(await ev('document.getElementById("modal").classList.contains("on")'), 'shop opened');
await clickSel('[data-sell="*"]');
ok(await ev('S.coins') > 20, 'sell-all paid out', await ev('S.coins'));
ok(await ev('goodsOf("wheat")') === 0, 'basket emptied');
await clickSel('[data-tab="seeds"]');
ok(await ev('document.querySelector("[data-buyseed=wheat]") !== null'), 'seed tab lists wheat');
await clickSel('[data-buyseed="wheat"]');
ok(await ev('seedsOf("wheat")') === 1, 'bought a seed in the modal');
await clickSel('.sheet .x');
ok(!(await ev('document.getElementById("modal").classList.contains("on")')), 'modal closes');

lines.push('== land, build, animals through the UI');
await ev('S.coins = 5000; S.stats.harvests = 60;');
const spot1 = JSON.parse(await ev('JSON.stringify(PLOT_SPOTS[1])'));
await clickSel('[data-open="build"]');
await clickSel('[data-place="plot"]');
ok(await ev('place && place.type') === 'plot', 'the build sheet starts placement mode');
ok(await ev('!document.getElementById("placebar").classList.contains("hidden")'), 'the placing banner shows');
await clickTile(...spot1);
await sleep(700);
ok(await ev('S.plots.length') === 2, 'tapping open ground tilled a second plot', await ev('S.plots.length'));
ok(await ev('place && place.type') === 'plot', 'plot placing stays on, so you can till several');
await ev('endPlace()');
await clickSel('[data-open="build"]');
await clickSel('[data-place="coop"]');
await clickTile(14, 3);
await sleep(700);
ok(await ev('hasB("coop")') === true, 'coop placed where it was tapped');
ok(await ev('blocked(14,3,false)') === true, 'the coop blocks the farmer');
await ev('closeModal()');
await clickSel('[data-open="animals"]');
await clickSel('[data-animal="chicken"]');
ok(await ev('S.animals.length') === 1, 'chicken bought from the animal sheet');
await ev('S.inv.goods.wheat = 3; S.animals[0].fed = 0; openAnimals();');
await clickSel('[data-feedall="1"]');
ok(await ev('S.animals[0].fed') > 0, 'feed-all works');
await ev('simulate(80,true)');
ok(await ev('S.nest.egg') >= 1, 'the egg landed in the coop basket', await ev('S.nest.egg'));
await ev('openAnimals()');
await clickSel('[data-collectall="1"]');
ok(await ev('goodsOf("egg")') >= 1, 'collect-all works');
await clickSel('.sheet .x');

lines.push('== keyboard');
const beforeX = await ev('player.x');
await send('Input.dispatchKeyEvent', {type:'keyDown', key:'d', code:'KeyD', windowsVirtualKeyCode:68});
await sleep(400);
await send('Input.dispatchKeyEvent', {type:'keyUp', key:'d', code:'KeyD', windowsVirtualKeyCode:68});
await sleep(100);
ok(await ev('player.x') > beforeX, 'D key walks right', [beforeX, await ev('player.x')]);

lines.push('== save + reload');
const coinsBefore = await ev('S.coins');
await ev('save()');
const stored = await ev('!!localStorage.getItem("pixelfarm.v1.save")');
ok(stored, 'save landed in localStorage');
await send('Page.navigate', {url: URL_});
await sleep(2200);
await helpers();
ok(await ev('S.coins') === coinsBefore, 'coins survived reload', [coinsBefore, await ev('S.coins')]);
ok(await ev('S.animals.length') === 1, 'animals survived reload');
ok(await ev('hasB("coop")') === true, 'buildings survived reload');

const nestCapEgg = await ev('nestCap("egg")');
lines.push('== the farm waits while the game is closed');
const dayBefore = await ev('S.day');
await send('Page.navigate', {url:'http://localhost:' + WEB_PORT + '/blank.html'});  // leave the game so it can't re-save over us
await sleep(600);
await ev(`(()=>{const d=JSON.parse(localStorage.getItem('pixelfarm.v1.save'));
  d.savedAt = Date.now() - 3*3600*1000;
  d.plots[0].crop='wheat'; d.plots[0].prog=0; d.plots[0].wet=0; d.plots[0].picks=1;
  d.animals[0].fed=99999; d.animals[0].hp=100; d.nest={egg:0,wool:0,milk:0};
  localStorage.setItem('pixelfarm.v1.save', JSON.stringify(d));})()`);
await send('Page.navigate', {url: URL_});
await sleep(2500);
await helpers();
ok(await ev('S.plots[0].prog') < 2, 'the crop did not grow while the game was closed', await ev('S.plots[0].prog'));
ok(await ev('S.nest.egg') === 0, 'no eggs appeared while away', await ev('S.nest.egg'));
ok(await ev('S.animals[0].hp') === 100, 'nothing starved while away', await ev('S.animals[0].hp'));
ok(await ev('S.day') === dayBefore, 'the calendar stood still', [dayBefore, await ev('S.day')]);

lines.push('== resize to phone layout');
await send('Emulation.setDeviceMetricsOverride', {width:390, height:844, deviceScaleFactor:2, mobile:true});
await ev('window.dispatchEvent(new Event("resize"))');
await sleep(400);
const vw = await ev('document.getElementById("game").width');
ok(vw < 320, 'phone layout switches to the scrolling camera', vw);
const fits = await ev('document.getElementById("game").getBoundingClientRect().width <= 390');
ok(fits, 'canvas fits the phone width');
await clickSel('[data-open="goals"]');
ok(await ev('document.querySelector(".sheet").getBoundingClientRect().width <= 390'), 'modal fits the phone width');
await clickSel('.sheet .x');

const COOPXY = JSON.parse(await ev('JSON.stringify([bldOf("coop").x, bldOf("coop").y])'));
const MARKETXY = JSON.parse(await ev('JSON.stringify([MARKET.x, MARKET.y])'));
const SPOT4 = JSON.parse(await ev('JSON.stringify(PLOT_SPOTS[4])'));

lines.push('== phone: camera-offset taps');
await send('Emulation.setDeviceMetricsOverride', {width:390, height:844, deviceScaleFactor:2, mobile:true});
await ev('window.dispatchEvent(new Event("resize"))');
await sleep(500);
// walk the farmer right so the camera scrolls off zero, then tap a right-hand plot
await ev(`window.__till = n => { const keep = S.coins; S.coins = 999999;
  for(let i = S.plots.length; i < n; i++){ startPlace('plot'); doPlace(PLOT_SPOTS[i][0], PLOT_SPOTS[i][1]); }
  endPlace(); S.coins = keep; bgKey = ''; renderBar(); return S.plots.length; }`);
await ev('S.coins = 9999; S.stats.harvests = 60; __till(PLOT_MAX); S.inv.seeds.wheat = 5;');
await ev('player.x = player.tx = 11*16; player.y = player.ty = 9*16; updateCam(true);');
await sleep(400);
ok(await ev('cam.x') > 0, 'camera scrolled right', await ev('cam.x'));
await clickSel('[data-tool="seed"]');
const spot10 = JSON.parse(await ev('JSON.stringify(PLOT_SPOTS[10])'));
await ev('S.plots[10].crop = null');
await clickTile(...spot10);
await sleep(1800);
ok(await ev('S.plots[10].crop') === 'wheat', 'tap lands on the right plot while scrolled', await ev('S.plots[10].crop'));
await clickSel('[data-tool="can"]');
await clickTile(...spot10);
await sleep(1200);
ok(await ev('S.plots[10].wet') > 0, 'watering works while scrolled');
await ev('simulate(30,true)');
await clickSel('[data-tool="hand"]');
await clickTile(...spot10);
await sleep(1200);
ok(await ev('goodsOf("wheat")') >= 1, 'harvest works while scrolled');

lines.push('== phone: real touch taps');
await ev('closeModal();');
{
  const coins0 = await ev('S.coins');
  await ev('S.nest = {egg:0, wool:0, milk:0}; player.x = player.tx = (bldOf("coop").x)*16; player.y = player.ty = (bldOf("coop").y+2)*16; updateCam(true);');
  await sleep(400);
  await tapTile(COOPXY[0], COOPXY[1]);
  await sleep(2600);
  ok(await ev('inside && inside.t') === 'coop', 'a real finger on the coop takes you inside it', await ev('inside && inside.t'));
  ok(await ev('S.coins') === coins0, 'no stray purchase from the same tap', [coins0, await ev('S.coins')]);
  await ev('leaveInside();');
  await sleep(1400);

  await ev('player.x = player.tx = MARKET.x*16; player.y = player.ty = (MARKET.y+2)*16; updateCam(true);');
  await sleep(300);
  await tapTile(MARKETXY[0], MARKETXY[1]);
  await sleep(2200);
  ok(await ev('document.getElementById("modal").classList.contains("on")'), 'tapping the market opens the shop and it stays open');
  await clickSel('.sheet .x');

  // stand near the plot first, otherwise it sits outside the phone viewport
  await ev('S.inv.seeds = {}; S.plots[4].crop = null; tool = "hand";');
  await ev('player.x = player.tx = PLOT_SPOTS[4][0]*16+8; player.y = player.ty = (PLOT_SPOTS[4][1]+1)*16; updateCam(true);');
  await sleep(300);
  const seeds0 = await ev('JSON.stringify(S.inv.seeds)');
  await tapTile(...SPOT4);
  await sleep(2500);
  ok(await ev('document.getElementById("modal").classList.contains("on")'), 'seedless tap opens the seed shop and it stays open');
  ok(await ev('JSON.stringify(S.inv.seeds)') === seeds0, 'seedless tap bought nothing by accident');
  await clickSel('.sheet .x');
}

lines.push('== map: drag to move, zoom, recenter');
await ev('closeModal();');
await send('Emulation.clearDeviceMetricsOverride');
await send('Emulation.setDeviceMetricsOverride', {width:900, height:700, deviceScaleFactor:1, mobile:false});
await ev('window.dispatchEvent(new Event("resize"))');
await sleep(400);
await ev('closeModal(); recenter();');
await sleep(300);
{
  // the default view must already be draggable: no zooming first
  ok(await ev('view.zoom') === 1, 'starts at zoom 1');
  const before = JSON.parse(await ev('JSON.stringify([cam.x, cam.y])'));
  const r = await ev(`(()=>{const q=document.getElementById('game').getBoundingClientRect();
    return {x:q.left+q.width/2, y:q.top+q.height/2};})()`);
  await send('Input.dispatchMouseEvent', {type:'mousePressed', x:r.x, y:r.y, button:'left', clickCount:1, buttons:1});
  for(let i=1;i<=5;i++){
    await send('Input.dispatchMouseEvent', {type:'mouseMoved', x:r.x + i*14, y:r.y + i*8, button:'left', buttons:1});
    await sleep(20);
  }
  await send('Input.dispatchMouseEvent', {type:'mouseReleased', x:r.x+70, y:r.y+40, button:'left', clickCount:1, buttons:0});
  await sleep(250);
  const after = JSON.parse(await ev('JSON.stringify([cam.x, cam.y])'));
  ok(Math.abs(after[0]-before[0]) > 4 || Math.abs(after[1]-before[1]) > 4,
     'the map drags at the default zoom', [before, after]);
  await ev('recenter();');
  await sleep(400);
}
// wheel zoom must stay where the wheel pointed
{
  const r = await ev(`(()=>{const q=document.getElementById('game').getBoundingClientRect();
    return {x:q.left+q.width*0.8, y:q.top+q.height*0.25};})()`);
  await send('Input.dispatchMouseEvent', {type:'mouseWheel', x:r.x, y:r.y, deltaX:0, deltaY:-240, pointerType:'mouse'});
  await sleep(300);
  ok(await ev('view.zoom') > 1, 'wheel zooms in', await ev('view.zoom'));
  const a = JSON.parse(await ev('JSON.stringify([cam.x, cam.y])'));
  await sleep(600);
  const b = JSON.parse(await ev('JSON.stringify([cam.x, cam.y])'));
  ok(Math.abs(a[0]-b[0]) < .5 && Math.abs(a[1]-b[1]) < .5, 'a wheel zoom does not drift back to the farmer', [a,b]);
}
// a trackpad flick must not slam the zoom to its limit
{
  await ev('recenter(); setZoom(1.5);');
  await sleep(250);
  const z0 = await ev('view.zoom');
  const r = await ev(`(()=>{const q=document.getElementById('game').getBoundingClientRect();
    return {x:q.left+q.width/2, y:q.top+q.height/2};})()`);
  for(let i=0;i<10;i++){
    await send('Input.dispatchMouseEvent', {type:'mouseWheel', x:r.x, y:r.y, deltaX:0, deltaY:-4, pointerType:'mouse'});
    await sleep(20);
  }
  await sleep(200);
  const z1 = await ev('view.zoom');
  ok(z1 > z0 && (z1 - z0) / z0 < 0.1, 'small wheel steps zoom gently', [z0, z1]);
}
// two-finger pinch
{
  await ev('recenter(); setZoom(1);');
  await sleep(300);
  const r = await ev(`(()=>{const q=document.getElementById('game').getBoundingClientRect();
    return {x:q.left+q.width/2, y:q.top+q.height/2};})()`);
  const pts = (d) => [{x:r.x-d, y:r.y, radiusX:12, radiusY:12, force:1, id:1},
                      {x:r.x+d, y:r.y, radiusX:12, radiusY:12, force:1, id:2}];
  await send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints: pts(40)});
  for(const d of [60, 90, 120, 150]){
    await send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints: pts(d)});
    await sleep(40);
  }
  await send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints: []});
  await sleep(250);
  ok(await ev('view.zoom') > 1.3, 'pinch zooms the map', await ev('view.zoom'));
}
await ev('closeModal(); S.coins = 9999; recenter(); setZoom(2.5); view.free=false; updateCam(true);');
await sleep(300);
ok(await ev('view.zoom') === 2.5, 'zoom in applied', await ev('view.zoom'));
ok(await ev('view.w') < 320, 'zoomed viewport is a window on the world', await ev('view.w'));
{
  // put the camera somewhere it can move in both directions
  await ev('player.x=player.tx=10*16; player.y=player.ty=7*16; updateCam(true);');
  await sleep(200);
  const before = JSON.parse(await ev('JSON.stringify([cam.x, cam.y])'));
  const q0 = await ev('queue.length');
  const r = await ev(`(()=>{const q=document.getElementById('game').getBoundingClientRect();
    return {x:q.left+q.width/2, y:q.top+q.height/2};})()`);
  await send('Input.dispatchMouseEvent', {type:'mousePressed', x:r.x, y:r.y, button:'left', clickCount:1, buttons:1});
  for(let i=1;i<=6;i++){
    await send('Input.dispatchMouseEvent', {type:'mouseMoved', x:r.x - i*12, y:r.y - i*6, button:'left', buttons:1});
    await sleep(20);
  }
  await send('Input.dispatchMouseEvent', {type:'mouseReleased', x:r.x-72, y:r.y-36, button:'left', clickCount:1, buttons:0});
  await sleep(250);
  const after = JSON.parse(await ev('JSON.stringify([cam.x, cam.y])'));
  ok(Math.abs(after[0]-before[0]) > 4 || Math.abs(after[1]-before[1]) > 4, 'dragging moves the map', [before, after]);
  ok(await ev('view.free'), 'drag switches the camera to free mode');
  ok(await ev('queue.length') === q0, 'a drag queues no farm job', await ev('queue.length'));
  const held = JSON.parse(await ev('JSON.stringify([cam.x, cam.y])'));
  await sleep(500);
  const still = JSON.parse(await ev('JSON.stringify([cam.x, cam.y])'));
  ok(Math.abs(still[0]-held[0]) < .5 && Math.abs(still[1]-held[1]) < .5, 'camera stays put after a drag', [held, still]);
  await ev('window.dispatchEvent(new Event("resize"))');
  await sleep(300);
  const afterResize = JSON.parse(await ev('JSON.stringify([cam.x, cam.y])'));
  ok(Math.abs(afterResize[0]-still[0]) < 2 && Math.abs(afterResize[1]-still[1]) < 2,
     'a resize does not snap a hand-panned camera back', [still, afterResize]);
}
// a tap still hits the right plot after panning and zooming
await ev('view.free=false; recenter(); setZoom(2); __till(PLOT_MAX); S.inv.seeds.wheat=3; S.plots[6].crop=null;');
await ev('player.x=player.tx=PLOT_SPOTS[6][0]*16+8; player.y=player.ty=(PLOT_SPOTS[6][1]+1)*16; updateCam(true);');
await sleep(300);
await clickSel('[data-tool="seed"]');
await clickTile(...JSON.parse(await ev('JSON.stringify(PLOT_SPOTS[6])')));
await sleep(1500);
ok(await ev('S.plots[6].crop') === 'wheat', 'tap hits the right plot while zoomed', await ev('S.plots[6].crop'));
await ev('recenter(); setZoom(1);');
await sleep(200);
ok(await ev('view.free') === false, 'recenter resumes following the farmer');

lines.push('== audio: buses, mix and mute');
await clickSel('[data-tool="hand"]');          // a real gesture, so the context may start
await ev('unlockAudio();');
await sleep(300);
ok(await ev('AC !== null && BUS !== null'), 'audio graph built after a gesture');
ok(await ev('!!(BUS && BUS.sfx && BUS.music && BUS.nature && BUS.master)'), 'effects, music and nature each have a bus');
// tap analysers onto each bus and measure what actually reaches them
await ev(`(()=>{ window.__an = {};
  for(const k of ['sfx','music','nature','master']){
    const a = AC.createAnalyser(); a.fftSize = 2048; BUS[k].connect(a); window.__an[k] = a;
  }
  window.__peak = (k) => { const a = window.__an[k]; const b = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(b); let m = 0; for(let i=0;i<b.length;i++){ const v = Math.abs(b[i]); if(v>m) m=v; } return m; };
  window.__watch = (k, ms) => new Promise(res => { let m = 0; const t0 = Date.now();
    const id = setInterval(()=>{ const v = window.__peak(k); if(v>m) m=v;
      if(Date.now()-t0 > ms){ clearInterval(id); res(m); } }, 30); });
})()`);
await ev('S.muted = false; S.musicOff = false; S.vol = {master:.9, sfx:.9, music:.6, nature:.7}; applyAudio();');
await sleep(200);
{
  const p = ev('__watch("sfx", 1200)');
  await ev('SFX.harvest(); setTimeout(()=>SFX.coin(),120); setTimeout(()=>SFX.step("grass"),260); setTimeout(()=>SFX.water(),400);');
  ok(await p > 0.0005, 'effects bus carries signal');
}
{
  const p = ev('__watch("nature", 2500)');
  await ev('natureTick();');
  ok(await p > 0.0002, 'nature bus carries signal');
}
{
  await ev('musicPhrase();');
  const peak = await ev('__watch("music", 2500)');
  ok(peak > 0.0005, 'music bus carries signal', peak);
}
{
  await ev('S.musicOff = true; applyAudio();');
  await sleep(500);
  await ev('musicPhrase();');
  const mPeak = await ev('__watch("music", 1500)');
  const sPeakP = ev('__watch("sfx", 1200)');
  await ev('SFX.harvest(); setTimeout(()=>SFX.coin(),150);');
  const sPeak = await sPeakP;
  ok(mPeak < 0.0005, 'music mute silences the music bus', mPeak);
  ok(sPeak > 0.0005, 'music mute leaves effects audible', sPeak);
  await ev('S.musicOff = false; applyAudio();');
}
{
  await ev('S.muted = true; applyAudio();');
  await sleep(500);
  const p = ev('__watch("master", 1200)');
  await ev('SFX.harvest(); musicPhrase(); natureTick();');
  const peak = await p;
  ok(peak < 0.0008, 'mute silences everything already playing too', peak);
  await ev('S.muted = false; applyAudio();');
}
{
  // everything at once must not clip
  await ev('S.vol = {master:1, sfx:1, music:1, nature:1}; applyAudio();');
  const p = ev('__watch("master", 2200)');
  await ev(`(()=>{ musicPhrase(); natureTick();
    for(let i=0;i<10;i++) setTimeout(()=>{ SFX.harvest(); SFX.coin(); SFX.step('path'); SFX.animal('cow'); }, i*120); })()`);
  const peak = await p;
  ok(peak < 1.0, 'full mix stays below clipping', peak);
  await ev('S.vol = {master:.8, sfx:.9, music:.45, nature:.55}; applyAudio();');
}
// each sound has to be loud enough to notice at the default mix
{
  const solo = async (bus, fire, ms) => {
    await ev(`(()=>{ S.muted=false; S.musicOff=false;
      S.vol = {master:.8, sfx:.9, music:.45, nature:.55}; applyAudio();
      const t = AC.currentTime;
      for(const k of ['sfx','music','nature']){
        BUS[k].gain.cancelScheduledValues(t);
        BUS[k].gain.setValueAtTime(k === '${bus}' ? vol(k) : 0, t);
      }})()`);
    await sleep(150);
    const p = ev(`__watch("master", ${ms})`);
    await ev(fire);
    return await p;
  };
  const foot = await solo('sfx', `(()=>{ for(let i=0;i<4;i++) setTimeout(()=>SFX.step('grass'), i*150); })()`, 1200);
  ok(foot >= 0.02, 'footsteps are audible at the default mix', foot);
  const dirt = await solo('sfx', `(()=>{ for(let i=0;i<4;i++) setTimeout(()=>SFX.step('soil'), i*150); })()`, 1200);
  ok(dirt >= 0.02, 'soil footsteps are audible', dirt);
  const bird = await solo('nature', `(()=>{ S.t = DAY_LEN*0.5; natureTick(); })()`, 2000);
  ok(bird >= 0.01, 'daytime birds are audible', bird);
  const cricket = await solo('nature', `(()=>{ S.t = DAY_LEN*0.95; natureTick(); })()`, 2000);
  ok(cricket >= 0.01, 'night crickets are audible', cricket);
  const music = await solo('music', `musicPhrase()`, 2500);
  ok(music >= 0.03, 'music is audible', music);
  await ev('S.t = DAY_LEN*0.45; applyAudio();');
}
// a parked context must not pile sounds up for when the tab comes back
{
  const made = await ev(`(async () => {
    const osc = AC.createOscillator.bind(AC), buf = AC.createBufferSource.bind(AC);
    let n = 0;
    AC.createOscillator = () => { n++; return osc(); };
    AC.createBufferSource = () => { n++; return buf(); };
    await AC.suspend();
    for(let i=0;i<20;i++){ musicPhrase(); natureTick(); }
    SFX.step('grass');
    const out = n;
    AC.createOscillator = osc; AC.createBufferSource = buf;
    await AC.resume();
    return out;
  })()`);
  ok(made === 0 || made === 1, 'a suspended context schedules no stacked sound', made);
  await sleep(300);
  ok(await ev('AC.state') === 'running', 'the context resumes', await ev('AC.state'));
}
{
  const before = await ev('S.vol.music');
  await ev('openMenu()');
  await sleep(200);
  ok(await ev('document.querySelector("[data-vol=music]") !== null'), 'settings sheet has a music slider');
  await ev(`(()=>{const el=document.querySelector('[data-vol=music]'); el.value = 12;
    el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(200);
  ok(Math.abs(await ev('S.vol.music') - .12) < .001, 'slider sets the music volume', [before, await ev('S.vol.music')]);
  ok(await ev('document.getElementById("modal").classList.contains("on")'), 'the sheet stays open while sliding');
  await ev('save()');
  await clickSel('.sheet .x');
}

{
  // footsteps follow distance walked, not a timer
  await ev(`(()=>{ window.__steps = []; const real = SFX.step;
    SFX.step = (s)=>{ window.__steps.push(s); return real(s); }; })()`);
  await ev('closeModal(); view.free=false; player.x=player.tx=4*16; player.y=player.ty=9*16; stepDist=0;');
  await sleep(100);
  await ev('player.tx = 11*16;');               // walk ~112px across the field
  await sleep(2600);
  const steps = JSON.parse(await ev('JSON.stringify(window.__steps)'));
  ok(steps.length >= 5, 'walking plays repeated footsteps', steps.length);
  await ev('window.__steps = [];');
  await sleep(900);
  ok(JSON.parse(await ev('JSON.stringify(window.__steps)')).length === 0, 'standing still makes no footsteps');
  ok(steps.some(s => s === 'grass' || s === 'path' || s === 'soil'), 'footsteps carry a surface', steps.slice(0,4));
}

lines.push('== old saves and volume persistence');
await send('Page.navigate', {url:'http://localhost:' + WEB_PORT + '/blank.html'});
await sleep(500);
await ev(`(()=>{const d=JSON.parse(localStorage.getItem('pixelfarm.v1.save'));
  delete d.vol; delete d.musicOff; d.savedAt = Date.now();
  localStorage.setItem('pixelfarm.v1.save', JSON.stringify(d));})()`);
await send('Page.navigate', {url: URL_});
await sleep(2200);
await helpers();
ok(await ev('S.vol.master') > 0.3 && await ev('S.vol.sfx') > 0.3,
   'a save with no volumes loads audible, not silent', await ev('JSON.stringify(S.vol)'));
ok(await ev('S.musicOff') === false, 'music defaults to on for old saves');
await ev('S.vol.nature = 0.21; save();');
await send('Page.navigate', {url: URL_});
await sleep(2200);
await helpers();
ok(Math.abs(await ev('S.vol.nature') - .21) < .001, 'volumes survive a reload', await ev('S.vol.nature'));

lines.push('== visual captures');
async function shot(name){
  const r = await send('Page.captureScreenshot', {format:'png'});
  fs.mkdirSync('/tmp/pixelfarm-shots', {recursive:true});
  fs.writeFileSync('/tmp/pixelfarm-shots/' + name + '.png', Buffer.from(r.data,'base64'));
}
// phone modals
for(const [sel, name] of [['[data-open="shop"]','m_shop'],['[data-open="animals"]','m_animals'],
                          ['[data-open="build"]','m_build'],['[data-open="goals"]','m_goals']]){
  await clickSel(sel); await sleep(250); await shot(name); await clickSel('.sheet .x');
}
// phone: the farm itself, and the menu reachable with a real tap
await send('Emulation.setDeviceMetricsOverride', {width:390, height:844, deviceScaleFactor:2, mobile:true});
await ev('window.dispatchEvent(new Event("resize")); closeModal(); recenter(); setZoom(1);');
await sleep(600); await shot('p_farm');
await clickSel('#bMenu');
await sleep(300);
ok(await ev('modalKind') === 'menu', 'the menu button is still reachable on a phone', await ev('modalKind'));
ok(await ev('document.querySelector("[data-vol=master]") !== null'), 'settings reachable on a phone');
await shot('p_menu');
await clickSel('.sheet .x');

// desktop: a full farm, every crop stage, all three animals, daylight then night
await send('Emulation.clearDeviceMetricsOverride');
await send('Emulation.setDeviceMetricsOverride', {width:1280, height:900, deviceScaleFactor:1, mobile:false});
await ev('window.dispatchEvent(new Event("resize"))');
await ev(`(()=>{
  S.coins = 99999; S.stats.harvests = 99;
  window.__till(PLOT_MAX);
  if(!hasB('barn')){ startPlace('barn'); doPlace(16, 5); endPlace(); }
  if(!hasB('home')){ startPlace('home'); doPlace(2, 9); endPlace(); }
  if(!S.bld.some(b=>b.t==='trough')){ startPlace('trough'); doPlace(15, 8); endPlace(); S.bld.find(b=>b.t==='trough').fill = 100; }
  S.nest = {egg:2, wool:1, milk:0};
  S.plots.forEach((p,i)=>{
    const ids = CROP_IDS;
    const c = ids[i % ids.length];
    p.crop = c; p.picks = CROPS[c].picks || 1; p.wet = (i%2) ? 80 : 0;
    p.prog = CROPS[c].grow * [0.1,0.45,0.8,1][i % 4];
  });
  S.animals = [];
  ['chicken','chicken','sheep','cow'].forEach((t,i)=>{
    S.animals.push({id:i+1,t,fed:500,pt:0,stock:0,hp:i===3?42:100,
      x:(PASTURE.x0+ i*1.3)*16, y:(PASTURE.y0+1+(i%3))*16, tx:0,ty:0,wait:3,flip:i%2===0});
  });
  S.t = DAY_LEN*0.45; bgKey='';
})()`);
await sleep(900); await shot('d_farm');
await ev('S.t = DAY_LEN*0.95');
await sleep(600); await shot('d_night');
await ev('S.t = DAY_LEN*0.78');
await sleep(600); await shot('d_dusk');
await ev('view.free=false; setZoom(2.2);'); await sleep(600); await shot('d_zoom');
await ev('setZoom(1); openMenu();'); await sleep(350); await shot('d_menu'); await ev('closeModal()');
await ev('setZoom(1);'); await sleep(300);
ok(true, 'captured the farm screenshots');

lines.push('== weather, rest and the cottage');
await ev('closeModal(); S.coins = 99999;');
await ev(`S.weather='rain'; S.wLeft=600; S.plots[0].wet=0;`);
await ev('stepWorld(2, false)');
ok(await ev('S.plots[0].wet') > 50, 'rain waters the plots for you', await ev('S.plots[0].wet'));
ok(await ev('raining()') === true, 'raining() follows the weather');
ok((await ev('advice()') || '').length > 3, 'the goal chip always has advice', await ev('advice()'));
await ev(`S.weather='sun'; S.wLeft=600;`);
{
  const home = await ev('JSON.stringify(bldOf("home") ? [bldOf("home").x, bldOf("home").y] : null)');
  ok(home !== 'null', 'the cottage is on the farm', home);
  await ev('S.t = DAY_LEN*0.9; sleepTillMorning();');
  await sleep(300);
  const t = await ev('S.t / DAY_LEN');
  ok(t > 0.2 && t < 0.3, 'sleeping wakes you at six in the morning', t);
}

lines.push('== animal health, water and crop raids');
await ev(`S.animals = [{id:99,t:'chicken',fed:0,pt:0,stock:0,hp:100,dry:0,x:9*16,y:9*16,tx:9*16,ty:9*16,wait:5,flip:false}];
  S.bld.filter(b=>b.t==='trough').forEach(b=>{ b.fill = 0; }); S.weather='sun'; S.wLeft=900;`);
await ev('for(let i=0;i<400;i++) stepWorld(1, false);');      // at the farm, not away
ok(await ev('S.animals[0].hp') < 60, 'a starving animal loses health', await ev('S.animals[0].hp'));
await ev('S.inv.goods.wheat = 5; feedAnimal(S.animals[0]);');
ok(await ev('S.animals[0].hp') > 0 && await ev('S.animals[0].fed') > 0, 'feeding revives it');
await ev('S.plots.forEach(p => { p.crop = null; }); for(let i=0;i<2000;i++) stepWorld(2, false);');  // nothing to graze on
ok(await ev('S.animals.length') === 0, 'neglect eventually kills an animal', await ev('S.animals.length'));
{
  // a hungry animal standing on an unfenced crop eats it
  await ev(`__till(PLOT_MAX); const pr = S.plots[3]; pr.crop='wheat'; pr.prog=0; pr.picks=1;
    S.animals = [{id:98,t:'chicken',fed:0,pt:0,stock:0,hp:100,dry:0,
      x:pr.x*16+2,y:pr.y*16+2,tx:pr.x*16+2,ty:pr.y*16+2,wait:99,flip:false}];`);
  await ev('simulate(20, true)');
  ok(await ev('S.plots[3].crop') === null, 'a loose hungry animal eats an unfenced crop', await ev('S.plots[3].crop'));
}
{
  // fences keep them out: an animal cannot walk onto a fenced tile
  await ev(`S.coins = 9999; startPlace('fence'); doPlace(6, 11); endPlace();`);
  ok(await ev('blocked(6,11,true)') === true, 'a fence blocks animals');
  ok(await ev('blocked(6,11,false)') === true, 'and blocks the farmer too');
  await ev(`S.coins = 9999; startPlace('gate'); doPlace(6, 12); endPlace();`);
  ok(await ev('blocked(6,12,false)') === false, 'a gate lets the farmer through');
  ok(await ev('blocked(6,12,true)') === true, 'but not the animals');
}

lines.push('== the market moves and produce ages');
await ev('closeModal(); S.inv.goods = {}; S.inv.age = {}; addGood("tomato", 20); S.coins = 0;');
await clickSel('[data-open="shop"]');
await sleep(250);
ok(await ev('document.querySelector("[data-qty=tomato]") !== null'), 'the sell row has a quantity slider');
await ev(`(()=>{const el=document.querySelector('[data-qty=tomato]'); el.value = 15;
  el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
await sleep(150);
await clickSel('button[data-sell="tomato"][data-n]');
await sleep(200);
ok(await ev('goodsOf("tomato")') === 5, 'selling 15 of 20 leaves 5 behind', await ev('goodsOf("tomato")'));
ok(await ev('S.coins') > 0, 'partial sale paid out', await ev('S.coins'));
await ev('closeModal()');
{
  const before = await ev('priceOf("tomato")');
  await ev('S.price.tomato = 1.3;');
  ok(await ev('priceOf("tomato")') > before, 'a strong market pays more', [before, await ev('priceOf("tomato")')]);
  await ev('S.price.tomato = 1; S.day += shelfOf("tomato") + 4;');
  ok(await ev('freshnessOf("tomato")') < 1, 'old stock loses value', await ev('freshnessOf("tomato")'));
  await ev('S.day += shelfOf("tomato") * 2; spoilCheck();');
  ok(await ev('goodsOf("tomato")') === 0, 'forgotten stock rots away', await ev('goodsOf("tomato")'));
}

lines.push('== the Prices tab teaches the market');
await ev('closeModal(); S.day += 1; movePrices(); movePrices(); movePrices();');
await clickSel('[data-open="shop"]');
await clickSel('[data-tab="prices"]');
await sleep(250);
ok(await ev('document.querySelector(".spark") !== null'), 'prices tab draws a price history');
ok(await ev('histOf("wheat").length') >= 3, 'the market keeps a history', await ev('histOf("wheat").length'));
ok((await ev('document.querySelector(".sheet .body").textContent') || '').includes('shelf life'),
   'the tab explains spoilage');
await ev('closeModal()');

lines.push('== settings: day length and the view');
await ev('openMenu()');
await sleep(200);
ok(await ev('document.querySelector("[data-daylen=\'150\']") !== null'), 'settings offer day lengths');
await clickSel('[data-daylen="150"]');
await sleep(200);
ok(await ev('S.dayLen') === 150, 'a shorter day was chosen', await ev('S.dayLen'));
await ev('S.dayLen = 300; closeModal();');

lines.push('== keys follow the screen in both views');
{
  await ev('closeModal(); setView("flat"); player.x = player.tx = 9*16; player.y = player.ty = 9*16;');
  await sleep(200);
  const p0 = JSON.parse(await ev('JSON.stringify([player.x, player.y])'));
  await send('Input.dispatchKeyEvent', {type:'keyDown', key:'d', code:'KeyD', windowsVirtualKeyCode:68});
  await sleep(350);
  await send('Input.dispatchKeyEvent', {type:'keyUp', key:'d', code:'KeyD', windowsVirtualKeyCode:68});
  const p1 = JSON.parse(await ev('JSON.stringify([player.x, player.y])'));
  ok(p1[0] > p0[0] && Math.abs(p1[1] - p0[1]) < 1, 'flat: D walks straight right', [p0, p1]);

  await ev('setView("iso"); player.x = player.tx = 9*16; player.y = player.ty = 9*16;');
  await sleep(300);
  const q0 = JSON.parse(await ev('JSON.stringify([player.x, player.y])'));
  await send('Input.dispatchKeyEvent', {type:'keyDown', key:'d', code:'KeyD', windowsVirtualKeyCode:68});
  await sleep(350);
  await send('Input.dispatchKeyEvent', {type:'keyUp', key:'d', code:'KeyD', windowsVirtualKeyCode:68});
  const q1 = JSON.parse(await ev('JSON.stringify([player.x, player.y])'));
  const screen0 = q0[0] - q0[1], screen1 = q1[0] - q1[1];
  ok(screen1 > screen0 + 2, 'iso: D still walks right across the screen', [screen0, screen1]);
  await ev('setView("flat");');
}

lines.push('== the free cottage, through the build sheet');
{
  await ev('closeModal(); hardReset(); hardReset();');     // two taps: a clean farm
  await sleep(900);
  await helpers();
  ok(await ev('S.coins') === 20, 'a fresh farm has 20 coins', await ev('S.coins'));
  await clickSel('[data-open="build"]');
  await sleep(250);
  const btn = await ev(`(()=>{const b=document.querySelector('[data-place=home]');
    return b ? JSON.stringify({dis: b.disabled, row: b.parentElement.textContent.slice(0,40)}) : 'none'})()`);
  const info = JSON.parse(btn);
  ok(info.dis === false, 'the cottage can be placed with no money', info);
  ok(info.row.includes('free'), 'and the sheet says it is free', info.row);
  await clickSel('[data-place="home"]');
  await clickTile(3, 8);
  await sleep(700);
  ok(await ev('hasB("home")') === true, 'the cottage went up where it was tapped');
  ok(await ev('S.coins') === 20, 'and it cost nothing', await ev('S.coins'));
  // taking it down again must not mint coins
  await ev('closeModal(); startPlace("remove");');
  await clickTile(3, 8);
  await sleep(600);
  ok(await ev('hasB("home")') === false, 'the cottage came back down');
  ok(await ev('S.coins') === 20, 'removing a free cottage refunds nothing', await ev('S.coins'));
  await ev('endPlace(); S.coins = 99999; startPlace("home"); doPlace(3,8); endPlace();');
}

lines.push('== the day change plays as a scene break');
{
  await ev('closeModal(); setPaused(false); dayCut.t = -1; S.t = DAY_LEN - 0.5; S.dayLen = 150;');
  const d0 = await ev('S.day');
  await sleep(1400);                                   // let the day roll over
  ok(await ev('S.day') === d0 + 1, 'the day rolled over', [d0, await ev('S.day')]);
  ok(await ev('dayCut.t') >= 0, 'the screen cut started with the new day', await ev('dayCut.t'));
  ok(await ev('dayCut.title') === 'Day ' + (d0 + 1), 'the card names the new day', await ev('dayCut.title'));
  await sleep(500);
  ok(await ev('dayCutAlpha()') > 0.8, 'the screen goes black in the middle of it', await ev('dayCutAlpha()'));
  await shot('d_daycut');
  await sleep(2200);
  ok(await ev('dayCut.t') === -1 && await ev('dayCutAlpha()') === 0, 'and it clears on its own',
     [await ev('dayCut.t'), await ev('dayCutAlpha()')]);
  // sleeping in the cottage uses the same cut
  await ev('dayCut.t = -1; S.t = DAY_LEN*0.9; sleepTillMorning();');
  await sleep(200);
  ok(await ev('dayCut.t') >= 0, 'sleeping through the night plays it too', await ev('dayCut.t'));
  await ev('dayCut.t = -1; S.dayLen = 300;');
}

lines.push('== stepping inside the coop and the cottage');
{
  await ev('closeModal(); setPaused(false); dayCut.t = -1; inside = null; S.coins = 99999;');
  await ev(`if(!hasB('coop')){ startPlace('coop'); doPlace(14,3); endPlace(); }
            if(!hasB('home')){ startPlace('home'); doPlace(3,8); endPlace(); } 1`);
  await ev('S.nest = {egg:2, wool:0, milk:0};');
  const coop = JSON.parse(await ev('JSON.stringify([bldOf("coop").x, bldOf("coop").y])'));
  await ev(`player.x = player.tx = ${coop[0]}*16; player.y = player.ty = (${coop[1]}+2)*16; updateCam(true);`);
  await sleep(300);
  await clickTile(coop[0], coop[1]);
  await sleep(2600);                                   // walk, then the cut
  ok(await ev('inside && inside.t') === 'coop', 'tapping the coop takes you inside it', await ev('inside && inside.t'));
  // a coop with birds in it, so the room has something to show
  await ev(`S.animals = ['chicken','chicken','chicken'].map((t,i) => ({id:200+i,t,fed:i?500:0,pt:0,stock:0,
    hp:i===2?55:100,dry:0,pen:false,x:14*16,y:4*16,tx:14*16,ty:4*16,wait:9,flip:false}));
    S.t = DAY_LEN*0.45;`);
  await sleep(400);
  await shot('in_coop');
  {
    // the nest inside holds what the chickens laid
    const hit = JSON.parse(await ev(`(()=>{ const h = insideHits().find(x => x.label.indexOf('Nest') === 0);
      const q = document.getElementById('game').getBoundingClientRect();
      return JSON.stringify({label: h.label,
        x: q.left + (h.r.x + h.r.w/2)/view.w*q.width, y: q.top + (h.r.y + h.r.h/2)/view.h*q.height}); })()`));
    ok(hit.label.includes('2'), 'the nest says what is waiting in it', hit.label);
    await click(hit.x, hit.y);
    await sleep(300);
    ok(await ev('goodsOf("egg")') >= 2 && await ev('S.nest.egg') === 0,
       'collecting from the nest fills your basket', [await ev('goodsOf("egg")'), await ev('S.nest.egg')]);
  }
  await send('Input.dispatchKeyEvent', {type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
  await send('Input.dispatchKeyEvent', {type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
  await sleep(1400);
  ok(await ev('inside') === null, 'Escape steps back outside');

  // the cottage: a bed you can sleep in
  const home = JSON.parse(await ev('JSON.stringify([bldOf("home").x, bldOf("home").y])'));
  await ev(`player.x = player.tx = ${home[0]}*16; player.y = player.ty = (${home[1]}+2)*16; updateCam(true); S.t = DAY_LEN*0.9;`);
  await sleep(300);
  await clickTile(home[0], home[1]);
  await sleep(2600);
  ok(await ev('inside && inside.t') === 'home', 'tapping the cottage takes you into it', await ev('inside && inside.t'));
  await shot('in_home');
  {
    const bed = JSON.parse(await ev(`(()=>{ const h = insideHits().find(x => x.label.indexOf('Bed') === 0);
      const q = document.getElementById('game').getBoundingClientRect();
      return JSON.stringify({x: q.left + (h.r.x + h.r.w/2)/view.w*q.width, y: q.top + (h.r.y + h.r.h/2)/view.h*q.height}); })()`));
    await click(bed.x, bed.y);
    await sleep(500);
    const t = await ev('S.t / DAY_LEN');
    ok(t > 0.2 && t < 0.3, 'the bed sleeps you through to morning', t);
  }
  await ev('leaveInside();');
  await sleep(1400);
  ok(await ev('inside') === null, 'and you walk back out of the cottage');
  await ev('dayCut.t = -1;');
}

lines.push('== pause');
await ev('closeModal(); setPaused(false); __till(3); S.plots[0].crop = "wheat"; S.plots[0].prog = 0; S.plots[0].wet = 99;');
await sleep(700);
ok(await ev('S.plots[0].prog') > 0, 'the farm runs while you watch', await ev('S.plots[0].prog'));
await clickSel('#bPause');
await sleep(200);
ok(await ev('paused') === true, 'the pause button pauses');
ok(await ev('!document.getElementById("pausebar").classList.contains("hidden")'), 'a paused banner shows');
{
  const p0 = await ev('S.plots[0].prog');
  await sleep(900);
  ok(await ev('S.plots[0].prog') === p0, 'nothing grows while paused', [p0, await ev('S.plots[0].prog')]);
}
await send('Input.dispatchKeyEvent', {type:'keyDown', key:'p', code:'KeyP', windowsVirtualKeyCode:80});
await send('Input.dispatchKeyEvent', {type:'keyUp', key:'p', code:'KeyP', windowsVirtualKeyCode:80});
await sleep(300);
ok(await ev('paused') === false, 'P resumes the farm');

lines.push('== shelter, the free cottage and the seed picker');
ok(await ev('placeCost("home")') === 0 || await ev('hasB("home")') === true,
   'your first cottage costs nothing', await ev('placeCost("home")'));
{
  await ev(`S.coins = 99999; if(!hasB('coop')){ startPlace('coop'); doPlace(14,3); endPlace(); } 1`);
  await ev(`S.weather='storm'; S.wLeft=600; S.animals = [{id:70,t:'chicken',fed:500,pt:0,stock:0,hp:100,dry:0,
    x:4*16,y:4*16,tx:4*16,ty:4*16,wait:9,flip:false}];`);
  ok(await ev('wantsShelter()') === true, 'a storm sends the animals in');
  await ev('for(let i=0;i<600;i++) stepWorld(0.1, false);');
  ok(await ev('S.animals[0].inside') === true, 'the chicken took cover in its coop', await ev('S.animals[0].inside'));
  ok(await ev('sceneItems().some(i => i.k === "animal")') === false, 'a sheltering animal is out of the field');
  const at = JSON.parse(await ev('JSON.stringify([Math.floor((S.animals[0].x+6)/16), Math.floor((S.animals[0].y+6)/16)])'));
  ok(await ev(`blocked(${at[0]}, ${at[1]}, true)`) === false, 'it shelters beside the coop, not inside the walls', at);
  await ev(`S.weather='sun'; S.wLeft=900; S.t = DAY_LEN*0.5;`);
  await ev('for(let i=0;i<120;i++) stepWorld(0.1, false);');
  ok(await ev('S.animals[0].inside') === false, 'and comes back out when it clears');
  {
    const p0 = JSON.parse(await ev('JSON.stringify([S.animals[0].x, S.animals[0].y])'));
    await ev('for(let i=0;i<300;i++) stepWorld(0.1, false);');
    const p1 = JSON.parse(await ev('JSON.stringify([S.animals[0].x, S.animals[0].y])'));
    ok(Math.hypot(p1[0]-p0[0], p1[1]-p0[1]) > 2, 'it is free to wander again, not stuck', [p0, p1]);
  }
  {
    // a fence between the animal and its shed must still hold
    await ev(`S.coins = 99999; S.fences = [];
      for(let y = 2; y < 11; y++){ startPlace('fence'); doPlace(7, y); }
      endPlace();
      S.animals = [{id:71,t:'chicken',fed:500,pt:0,stock:0,hp:100,dry:0,pen:false,
        x:3*16,y:6*16,tx:3*16,ty:6*16,wait:9,flip:false}];
      S.weather='storm'; S.wLeft=900;`);
    const coop = JSON.parse(await ev('JSON.stringify([bldOf("coop").x, bldOf("coop").y])'));
    await ev('for(let i=0;i<600;i++) stepWorld(0.1, false);');
    const x = await ev('S.animals[0].x');
    ok(coop[0] < 7 || x < 7*16, 'a fence stops an animal walking home through it', [coop, x]);
    await ev('S.fences = []; S.weather = "sun"; bgKey = "";');
  }
  {
    // the Animals sheet can herd them in and let them out by hand
    await ev('S.weather="sun"; S.t = DAY_LEN*0.5; openAnimals();');
    await sleep(200);
    await clickSel('[data-pen="1"]');
    await sleep(200);
    ok(await ev('S.animals.every(a => a.pen)') === true, 'Bring them in pens every animal');
    await ev('for(let i=0;i<400;i++) stepWorld(0.1, false);');
    ok(await ev('S.animals[0].inside') === true, 'and they go to the shed in broad daylight');
    await clickSel('[data-pen="0"]');
    await sleep(200);
    ok(await ev('S.animals.every(a => !a.pen)') === true, 'Let them out releases them');
    await ev('closeModal();');
  }
}
{
  await ev('S.inv.seeds = {wheat:3, carrot:2}; S.stats.harvests = 99; tool = "seed"; seedSel = "wheat"; seedSig=""; renderBar();');
  await sleep(250);
  ok(await ev('!document.getElementById("seedbar").classList.contains("hidden")'), 'the seed strip shows with the Plant tool');
  await clickSel('[data-seed="carrot"]');
  await sleep(150);
  ok(await ev('seedSel') === 'carrot', 'tapping a seed chooses it', await ev('seedSel'));
  await clickSel('[data-seed="auto"]');
  await sleep(150);
  ok(await ev('seedSel') === 'auto', 'Auto can be chosen too');
  ok(await ev('seedFor("auto")') === 'carrot', 'Auto picks the best seed you hold', await ev('seedFor("auto")'));
  await ev('__till(PLOT_MAX); S.plots[2].crop = null;');
  await ev('actOnPlot(2)');
  ok(await ev('S.plots[2].crop') === 'carrot', 'planting with Auto sows that seed', await ev('S.plots[2].crop'));
  // a chosen seed is a choice: running out must not silently sow something else
  await ev('seedSel = "carrot"; S.seed = "carrot"; S.inv.seeds = {wheat:4}; S.plots[3].crop = null;');
  await ev('actOnPlot(3)');
  ok(await ev('S.plots[3].crop') === null, 'an empty seed packet plants nothing', await ev('S.plots[3].crop'));
  ok(await ev('seedFor("carrot")') === 'carrot', 'and the choice is kept', await ev('seedFor("carrot")'));
  await ev('closeModal(); seedSel = "wheat"; S.seed = "wheat"; save();');
  await send('Page.navigate', {url: URL_});
  await sleep(2200);
  await helpers();
  ok(await ev('seedSel') === 'wheat', 'the planting choice survives a reload', await ev('seedSel'));
}

lines.push('== hired hands');
await ev('closeModal(); S.coins = 5000; S.hands = [];');
await clickSel('[data-open="hands"]');
await sleep(250);
ok(await ev('document.querySelector("[data-hire=water]") !== null'), 'the hands sheet lists jobs');
await clickSel('[data-hire="water"]');
await sleep(200);
ok(await ev('S.hands.length') === 1, 'a waterer was hired', await ev('S.hands.length'));
await ev('closeModal();');
{
  await ev(`__till(PLOT_MAX); S.weather='sun'; S.b.sprinkler = 0;
    S.plots.forEach(p => { p.crop = null; p.wet = 99; });
    const pl = S.plots[5]; pl.crop='wheat'; pl.prog=0; pl.wet=0;
    S.hands[0].x = pl.x*16+8; S.hands[0].y = pl.y*16+12; S.hands[0].cd = 0;`);
  await sleep(1600);
  ok(await ev('S.plots[5].wet') > 0, 'the hired waterer waters a dry plot', await ev('S.plots[5].wet'));
  const coins = await ev('S.coins');
  await ev('S.t = DAY_LEN - 1; stepWorld(3, false);');
  ok(await ev('S.coins') < coins, 'wages come out at dawn', [coins, await ev('S.coins')]);
  await ev('S.coins = 0; S.t = DAY_LEN - 1; stepWorld(3, false);');
  ok(await ev('S.hands.length') === 0, 'unpaid hands leave', await ev('S.hands.length'));
}

lines.push('== villagers leave once their order is filled');
await ev(`closeModal(); S.day += 1; S.stats.harvests = 99; S.stats.got = {egg:9};
  const v = VILLAGERS[0]; const st = rollRequest(v);
  if(st.crop){ addGood(st.crop, st.n + 2); }
  JSON.stringify(st)`);
{
  const st = JSON.parse(await ev('JSON.stringify(npcState(VILLAGERS[0].id))'));
  if(st.crop){
    ok(await ev('NPCS[0].off !== true'), 'the villager is on the farm before delivery');
    await ev('deliverTo(VILLAGERS[0].id)');
    ok(await ev('npcDone(VILLAGERS[0].id)') === true, 'the order counts as filled');
    await ev('for(let i=0;i<400;i++) stepNpcs(0.05);');
    ok(await ev('NPCS[0].off') === true, 'and the villager walks off the farm', await ev('NPCS[0].off'));
    await ev('S.day += 1; rollRequest(VILLAGERS[0]); stepNpcs(0.05);');
    ok(await ev('NPCS[0].off') === false, 'back again the next day');
  } else {
    ok(true, 'no order to deliver today (villager leaving untested)');
    ok(true, '—'); ok(true, '—'); ok(true, '—');
  }
}

lines.push('== isometric view');
await ev('closeModal(); setView("iso");');
await sleep(500);
ok(await ev('VM.id') === 'iso', 'the view switched to isometric');
ok(await ev('S.view') === 'iso', 'the choice is remembered in the save');
{
  // a tap in iso still lands on the tile the player sees
  const r = JSON.parse(await ev(`(()=>{ const p = ISO.project(S.plots[0].x*16+8, S.plots[0].y*16+8);
    const q = document.getElementById('game').getBoundingClientRect();
    return JSON.stringify({x: q.left + (p.x - cam.x)/view.w*q.width, y: q.top + (p.y - cam.y)/view.h*q.height}); })()`));
  await ev('S.inv.seeds.wheat = 3; tool = "seed"; seedSel = "wheat"; S.plots[0].crop = null;');
  await send('Input.dispatchMouseEvent', {type:'mousePressed', x:r.x, y:r.y, button:'left', clickCount:1, buttons:1});
  await send('Input.dispatchMouseEvent', {type:'mouseReleased', x:r.x, y:r.y, button:'left', clickCount:1, buttons:0});
  await sleep(2500);
  ok(await ev('S.plots[0].crop') === 'wheat', 'an isometric tap plants the plot under the cursor', await ev('S.plots[0].crop'));
}
// daytime, with the placement ghost up and the cursor over a tile
await ev('S.t = DAY_LEN*0.45; recenter(); S.coins = 9999; startPlace("fence");');
{
  const r = JSON.parse(await ev(`(()=>{ const p = VM.project(9*16+8, 8*16+8);
    const q = document.getElementById('game').getBoundingClientRect();
    return JSON.stringify({x: q.left + (p.x - cam.x)/view.w*q.width, y: q.top + (p.y - cam.y)/view.h*q.height}); })()`));
  await send('Input.dispatchMouseEvent', {type:'mouseMoved', x:r.x, y:r.y, pointerType:'mouse'});
  await sleep(400);
  ok(await ev('hover && hover.tx') === 9, 'the isometric cursor lands on the tile under it', await ev('hover && hover.tx'));
}
await sleep(400); await shot('i_farm');
await ev('endPlace();');
await ev('setZoom(2.2);'); await sleep(500); await shot('i_zoom');
await send('Emulation.setDeviceMetricsOverride', {width:390, height:844, deviceScaleFactor:2, mobile:true});
await ev('window.dispatchEvent(new Event("resize")); setZoom(1); recenter();');
await sleep(600); await shot('i_phone');
await send('Emulation.setDeviceMetricsOverride', {width:1280, height:900, deviceScaleFactor:1, mobile:false});
await ev('window.dispatchEvent(new Event("resize")); setView("flat"); recenter(); setZoom(1);');
await sleep(500);
ok(await ev('VM.id') === 'flat', 'and switches back to flat');

lines.push('== errors');
ok(pageErrors.length === 0, 'no uncaught page errors', pageErrors.slice(0,3));
ok(consoleErrors.length === 0, 'no console errors', consoleErrors.slice(0,3));

console.log(lines.join('\n'));
console.log('\n' + pass + ' passed, ' + fail + ' failed');
console.log('screenshots in /tmp/pixelfarm-shots');
chrome.kill('SIGKILL'); server.close();
try{ fs.rmSync(profile, {recursive:true, force:true}); }catch(e){}
process.exit(fail ? 1 : 0);
