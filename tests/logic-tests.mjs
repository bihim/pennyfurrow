// Logic tests for Pixel Farm: runs index.html's script against a stubbed DOM.
// Usage: node tests/logic-tests.mjs
import fs from 'fs';
import vm from 'vm';

const HTML = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
let js = HTML.match(/<script>([\s\S]*)<\/script>/)[1];
js += `
globalThis.__T = {
  get S(){return S}, set S(v){S=v},
  get tool(){return tool}, set tool(v){tool=v},
  get seedSel(){return seedSel}, set seedSel(v){seedSel=v},
  get pending(){return pending},
  flush(){ let guard=0; while(pending && guard++<20){ const f=pending.fn; pending=null; player.x=player.tx; player.y=player.ty; f(); nextJob(); } },
  get queueLen(){ return queue.length },
  actOnPlot, simulate, stepWorld, sellAll, sellOne, buySeed, buyAnimal, buyBuild, save, load, freshState,
  checkQuests, brokeAndStuck, feedAnimal, collectFrom, harvest, hardReset,
  CROPS, ANIMALS, PLOT_SPOTS, QUESTS, BUILDS, CROP_IDS, PLACE, PLOT_MAX, WEATHER,
  startPlace, doPlace, endPlace, canPlace, blocked, findPath, plotAt, bldAt, bldOf, hasB,
  openRest, openNpc, fillTrough, troughNear, troughs, STARVE_SECS, THIRST_SECS,
  nestTotal, nestCap, collectHouse, rollWeather, advice, sleepTillMorning,
  NPCS, VILLAGERS, hasRequest, deliverTo, rollRequest, npcState, npcAwake, stepNpcs,
  get place(){ return place },
  player, tapWorld, goodsOf, seedsOf, plotPrice, canMax, addGood, addSeed,
  openShop, openAnimals, openBuild, openGoals, openMenu, render, growTime, cropUnlocked,
  get sheetHTML(){ return sheet.innerHTML }
};
`;

/* ---------------- DOM stubs ---------------- */
const noop = () => {};
function ctxStub(){
  const c = new Proxy({}, {
    get(t,k){
      if(k in t) return t[k];
      if(k === 'canvas') return null;
      if(k === 'measureText') return txt => ({width: String(txt).length * 6});
      return (...a) => undefined;
    },
    set(t,k,v){ t[k]=v; return true; }
  });
  return c;
}
function elStub(tag){
  const el = {
    tagName:(tag||'div').toUpperCase(), width:0, height:0, children:[], _html:'',
    style:{}, dataset:{}, classList:{ add:noop, remove:noop, contains:()=>false, toggle:noop },
    getContext:()=>ctxStub(),
    addEventListener:noop, removeEventListener:noop,
    appendChild(c){ c._parent = this; this.children.push(c); return c; },
    remove(){ const p = this._parent; if(p){ const i = p.children.indexOf(this); if(i>=0) p.children.splice(i,1); } }, closest:()=>null, hasAttribute:()=>false, getAttribute:()=>null, setAttribute:noop,
    querySelector:()=>elStub(), querySelectorAll:()=>[], focus:noop, blur:noop,
    getBoundingClientRect:()=>({left:0,top:0,width:640,height:416}),
    scrollTop:0, clientWidth:900, clientHeight:700, textContent:'',
    get firstElementChild(){ return elStub(); },
    get firstChild(){ return this.children[0]; }
  };
  Object.defineProperty(el,'innerHTML',{ get(){return el._html}, set(v){ el._html = String(v); } });
  return el;
}
const cache = {};
const document = {
  createElement: t => elStub(t),
  querySelector: s => (cache[s] || (cache[s] = elStub())),
  getElementById: () => null,
  addEventListener: noop,
  hidden:false
};
const windowStub = {
  addEventListener: noop, removeEventListener: noop,
  devicePixelRatio:1,
  requestAnimationFrame: cb => 0,
  AudioContext: undefined, webkitAudioContext: undefined
};
const store = new Map();
const localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k,v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
  clear: () => store.clear()
};

let NOW = Date.now();
const sandbox = {
  document, window: windowStub, localStorage, console,
  requestAnimationFrame: cb => 0,
  performance: { now: () => NOW - 0 },
  setTimeout: (fn,ms) => 0, clearTimeout: noop, setInterval: () => 0,
  Math, Date: new Proxy(Date, { construct:(T,a)=> new T(...a), get:(t,k)=> k==='now' ? (()=>NOW) : t[k] }),
  JSON, Object, Array, String, Number, Boolean, Error, Proxy, isNaN, parseInt, parseFloat
};
sandbox.globalThis = sandbox;
sandbox.window.document = document;
vm.createContext(sandbox);
vm.runInContext(js, sandbox, {filename:'game.js'});
const T = sandbox.__T;
const advance = s => { NOW += s*1000; };

/* ---------------- assertions ---------------- */
let pass = 0, fail = 0;
const log = [];
function ok(cond, name, extra){
  if(cond){ pass++; log.push('  ok   ' + name); }
  else { fail++; log.push('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
}
function section(n){ log.push('\n== ' + n); console.error('>> ' + n); }

/* ---------------- tests ---------------- */
const S = () => T.S;

/* plots are placed by the player now; put them where they used to be */
function till(n){
  const keep = T.S.coins;
  T.S.coins = 999999;
  for(let i = T.S.plots.length; i < n; i++){
    T.startPlace('plot');
    T.doPlace(T.PLOT_SPOTS[i][0], T.PLOT_SPOTS[i][1]);
  }
  T.endPlace();
  T.S.coins = keep;
}
function farm(n){ T.S = T.freshState(); till(n === undefined ? 3 : n); }
function build(type, x, y){
  const keep = T.S.coins; T.S.coins = 999999;
  T.startPlace(type); T.doPlace(x, y); T.endPlace();
  T.S.coins = keep;
}

section('fresh start');
ok(S().coins === 20, 'starts with 20 coins', S().coins);
ok(T.seedsOf('wheat') === 1, 'starts with 1 wheat seed');
ok(S().plots.length === 0, 'no land is tilled for you');
ok(S().bld.length === 0, 'nothing is built for you');
till(1);
ok(S().plots.length === 1 && S().plots[0].x === T.PLOT_SPOTS[0][0], 'the first plot is placed where you tap');
ok(S().plots[0].crop === null, 'a fresh plot is empty');

section('plant / water / grow / harvest');
T.tool = 'seed'; T.seedSel = 'wheat';
T.actOnPlot(0);
ok(S().plots[0].crop === 'wheat', 'planted wheat');
ok(T.seedsOf('wheat') === 0, 'seed consumed');
T.tool = 'can';
T.actOnPlot(0);
ok(S().plots[0].wet > 0, 'plot is wet');
ok(S().water === 4, 'can spent one water', S().water);
T.simulate(26, true);
ok(S().plots[0].prog >= T.CROPS.wheat.grow, 'wheat finished in 26s wet', S().plots[0].prog);
T.tool = 'hand';
T.actOnPlot(0);
ok(T.goodsOf('wheat') === 1, 'harvested 1 wheat');
ok(S().plots[0].crop === null, 'plot cleared after harvest');
ok(S().stats.harvests === 1, 'harvest counted');

section('dry crops crawl but never die');
T.tool = 'seed'; T.addSeed('wheat', 1); T.actOnPlot(0);
S().plots[0].wet = 0;
T.simulate(26, true);
ok(S().plots[0].prog < T.CROPS.wheat.grow, 'dry crop not finished in 26s', S().plots[0].prog);
T.simulate(60, true);
ok(S().plots[0].prog >= T.CROPS.wheat.grow, 'dry crop still finishes eventually');
ok(S().plots[0].crop === 'wheat', 'dry crop is alive');
T.tool = 'hand'; T.actOnPlot(0);

section('selling');
const coinsBefore = S().coins;
const sold = T.sellAll();
ok(sold === 2 * T.CROPS.wheat.sell, 'sold 2 wheat at list price', sold);
ok(S().coins === coinsBefore + sold, 'coins credited');
ok(T.goodsOf('wheat') === 0, 'basket emptied');
ok(S().stats.earned >= sold, 'earned tracked');

section('land expansion by placing plots');
S().coins = 1000;
const price = T.plotPrice(S().plots.length);
T.startPlace('plot');
T.doPlace(T.PLOT_SPOTS[1][0], T.PLOT_SPOTS[1][1]);
ok(S().plots.length === 2, 'second plot tilled where it was placed');
ok(S().coins === 1000 - price, 'plot price charged', [S().coins, price]);
T.startPlace('plot');
T.doPlace(T.PLOT_SPOTS[1][0], T.PLOT_SPOTS[1][1]);
ok(S().plots.length === 2, 'cannot stack two plots on one tile');
T.endPlace();
S().coins = 0;
T.startPlace('plot');
ok(T.place === null, 'placing is refused when you cannot pay');
ok(S().plots.length === 2, 'and nothing was tilled');
ok(T.canPlace('coop', 2, 3) === false, 'the well blocks a building');
ok(T.canPlace('coop', 5, 2) === true, 'open grass takes a building');

section('seed shop');
S().coins = 100;
T.buySeed('wheat', 5);
ok(T.seedsOf('wheat') === 5, 'bought 5 seeds');
ok(S().coins === 100 - 5*T.CROPS.wheat.seed, 'seed cost charged');
S().coins = 0;
T.buySeed('wheat', 5);
ok(T.seedsOf('wheat') === 5, 'broke: purchase refused');

section('crop unlocks gate by harvests');
S().stats.harvests = 0;
ok(T.cropUnlocked('wheat') === true, 'wheat always open');
ok(T.cropUnlocked('pumpkin') === false, 'pumpkin locked early');
S().stats.harvests = 60;
ok(T.cropUnlocked('pumpkin') === true, 'pumpkin opens at 60 harvests');

section('regrowing crops');
S().coins = 5000; S().stats.harvests = 60;
T.buySeed('tomato', 1); T.tool = 'seed'; T.seedSel = 'tomato';
T.actOnPlot(1);
ok(S().plots[1].picks === T.CROPS.tomato.picks, 'tomato has 4 picks');
S().plots[1].wet = 999;
T.simulate(T.CROPS.tomato.grow + 1, true);
T.tool = 'hand'; T.actOnPlot(1);
ok(S().plots[1].crop === 'tomato' && S().plots[1].picks === 3, 'tomato stays after first pick');
ok(S().plots[1].cyc === 1, 'tomato entered regrow cycle');
ok(T.growTime(S().plots[1]) === T.CROPS.tomato.regrow, 'regrow time is shorter');
S().plots[1].wet = 999;
T.simulate(T.CROPS.tomato.regrow + 1, true);
T.actOnPlot(1); T.actOnPlot(1);
let guard = 0;
while(S().plots[1].crop && guard++ < 10){ S().plots[1].wet = 999; T.simulate(T.CROPS.tomato.regrow+1, true); T.actOnPlot(1); }
ok(S().plots[1].crop === null, 'tomato clears after its last pick');
ok(T.goodsOf('tomato') === 4, 'got 4 tomatoes total', T.goodsOf('tomato'));

section('buildings + animals');
S().coins = 5000;
T.buyAnimal('chicken');
ok(S().animals.length === 0, 'no chicken without a coop');
T.startPlace('coop');
ok(T.place && T.place.type === 'coop', 'choosing a building starts placement');
T.doPlace(14, 3);
ok(T.hasB('coop') === true, 'coop stands where it was placed');
ok(T.place === null, 'placement ends after a building goes down');
ok(T.blocked(14, 3, false) === true, 'you cannot walk through the coop');
T.buyAnimal('chicken');
ok(S().animals.length === 1, 'chicken bought');
for(let i=0;i<6;i++) T.buyAnimal('chicken');
ok(S().animals.length === 4, 'coop caps at 4 chickens', S().animals.length);
T.buyAnimal('cow');
ok(!S().animals.some(a=>a.t==='cow'), 'no cow without a barn');
ok(S().animals.every(x => !T.blocked(Math.floor((x.x+6)/16), Math.floor((x.y+6)/16), true)),
   'animals are placed on tiles they may stand on');

section('feeding + produce lands in the coop basket');
const a = S().animals[0];
a.fed = 0; a.pt = 0; S().nest.egg = 0;
S().inv.goods = {};
T.feedAnimal(a);
ok(a.fed === 0, 'cannot feed without wheat');
T.addGood('wheat', 1);
T.feedAnimal(a);
ok(a.fed > 0 && T.goodsOf('wheat') === 0, 'fed with wheat');
T.simulate(T.ANIMALS.chicken.prodT + 1, true);
ok(S().nest.egg >= 1, 'the egg is in the basket, not on the bird', S().nest.egg);
T.collectHouse('coop');
ok(T.goodsOf('egg') >= 1 && S().nest.egg === 0, 'basket emptied into your bag');
S().animals.forEach(x => { x.fed = 0; x.pt = 0; });
T.simulate(300, true);
ok(S().nest.egg === 0, 'hungry chickens make nothing');
S().animals.forEach(x => { x.fed = 9999; });
T.simulate(10000, true);
ok(S().nest.egg === T.nestCap('egg'), 'the basket fills to its cap and stops', S().nest.egg);

section('automation');
S().coins = 9999;
T.buyBuild('sprinkler');
S().plots.forEach(p => p.wet = 0);
T.stepWorld(1, true);
ok(S().plots.every(p => p.wet > 0), 'sprinkler waters every plot');
T.buyBuild('silo');
S().animals.forEach(x => { x.fed = 0; });
T.addGood('wheat', 4);
T.stepWorld(1, true);
ok(S().animals.every(x => x.fed > 0), 'silo feeds everyone');
T.buyBuild('collector');
S().nest.egg = 3;
T.stepWorld(1, true);
ok(S().nest.egg === 0 && T.goodsOf('egg') >= 3, 'collector empties the basket', [S().nest.egg, T.goodsOf('egg')]);

section('save / load round trip');
S().coins = 1234;
T.save();
const raw = store.get('pixelfarm.v1.save');
ok(!!raw, 'wrote to localStorage');
const snapshot = JSON.parse(raw);
ok(snapshot.v === 1 && snapshot.coins === 1234, 'save holds version + coins');
T.S = T.freshState();
ok(T.load() === true, 'load() accepts its own save');
ok(S().coins === 1234, 'coins restored', S().coins);
ok(S().animals.length === 4, 'animals restored');
ok(S().b.sprinkler === 1, 'upgrades restored');

section('corrupt / foreign saves are rejected safely');
store.set('pixelfarm.v1.save', '{{{not json');
ok(T.load() === false, 'garbage save rejected');
store.set('pixelfarm.v1.save', JSON.stringify({v:99, coins:1e9}));
ok(T.load() === false, 'wrong version rejected');
store.set('pixelfarm.v1.save', JSON.stringify({v:1, coins:-50, plots:[{on:true,crop:'nonsense',prog:'x'}], animals:[{t:'dragon'}], inv:null, stats:null}));
const okLoad = T.load();
ok(okLoad === true, 'partial save repaired, not dropped');
ok(S().coins === 0, 'negative coins clamped', S().coins);
ok(S().plots.length === 1 && S().plots[0].crop === null, 'unknown crop dropped, the plot kept');
ok(S().animals.length === 0, 'unknown animal dropped');
ok(S().plots.length <= T.PLOT_MAX, 'plot list stays inside its cap');
ok(typeof S().stats.harvests === 'number', 'stats rebuilt');

section('offline catch-up is capped and safe');
farm(1);
S().plots[0].crop = 'wheat'; S().plots[0].prog = 0; S().plots[0].wet = 9999; S().plots[0].picks = 1;
const t0 = Date.now();
T.simulate(48*3600, true);
const simMs = Date.now() - t0;
ok(S().plots[0].prog >= T.CROPS.wheat.grow, '48h away: crop finished');
ok(simMs < 4000, '8h cap keeps catch-up fast (' + simMs + 'ms)');
const dayAfter = S().day;
ok(dayAfter > 1 && dayAfter < 200, 'day counter advanced sanely', dayAfter);

section('no soft lock');
farm(1);
S().coins = 0; S().inv.seeds = {}; S().inv.goods = {}; S().plots.forEach(p => p.crop = null);
ok(T.brokeAndStuck() === true, 'detects the dead-broke state');
T.addSeed('wheat', 1);
ok(T.brokeAndStuck() === false, 'one seed is enough to recover');
S().inv.seeds = {}; S().plots[0].crop = 'wheat';
ok(T.brokeAndStuck() === false, 'a growing crop counts as not stuck');

section('quest chain runs in order');
farm(1);
T.checkQuests();
ok(S().quest === 0, 'starts on the first goal');
S().stats.planted = 1; S().stats.watered = 1; S().stats.harvests = 1;
T.checkQuests();
ok(S().quest === 3, 'first three goals clear', S().quest);
S().stats.sold = 1; till(2); S().stats.harvests = 10;
T.checkQuests();
ok(S().quest === 6, 'goals clear through "harvest 10"', S().quest);
build('coop', 5, 1); build('barn', 8, 1); S().stats.fed = 1; S().stats.got = {egg:5};
S().animals = [{id:1,t:'cow',fed:1,pt:0,stock:0,x:0,y:0,tx:0,ty:0,wait:1}];
S().b.sprinkler = 1; till(T.PLOT_MAX); S().stats.earned = 25000;
T.checkQuests();
ok(S().quest === T.QUESTS.length, 'full chain completes', S().quest);

section('UI panels render without throwing');
farm(3); S().coins = 5000; S().stats.harvests = 60;
for(const fn of ['openShop','openAnimals','openBuild','openGoals','openMenu','openRest']){
  let threw = null;
  try{ T[fn](fn === 'openShop' ? 'seeds' : undefined); }catch(e){ threw = e.message; }
  ok(!threw, fn + '() renders', threw);
}
let renderThrew = null;
try{ T.render(0.016); }catch(e){ renderThrew = e.stack; }
ok(!renderThrew, 'render() runs against the stub canvas', renderThrew);

section('tap routing: plot tap walks then acts');
farm(1); T.tool = 'seed'; T.seedSel = 'wheat';
const spot = T.PLOT_SPOTS[0];
T.tapWorld(spot[0]*16 + 8, spot[1]*16 + 8);
ok(!!T.pending, 'tap queued an action');
T.flush();
ok(S().plots[0].crop === 'wheat', 'queued action planted on arrival');

section('tap queue: quick taps all land');
farm(3); S().coins = 9999;
T.addSeed('wheat', 3); T.tool = 'seed'; T.seedSel = 'wheat';
T.tapWorld(T.PLOT_SPOTS[0][0]*16+8, T.PLOT_SPOTS[0][1]*16+8);
T.tapWorld(T.PLOT_SPOTS[1][0]*16+8, T.PLOT_SPOTS[1][1]*16+8);
T.tapWorld(T.PLOT_SPOTS[2][0]*16+8, T.PLOT_SPOTS[2][1]*16+8);
T.flush();
ok(S().plots[0].crop && S().plots[1].crop && S().plots[2].crop, 'three quick taps planted three plots',
   S().plots.slice(0,3).map(p=>p.crop));

section('queued taps remember their tool');
farm(3); S().coins = 9999;
T.addSeed('wheat', 3); T.tool = 'seed'; T.seedSel = 'wheat';
for(const i of [0,1,2]) T.tapWorld(T.PLOT_SPOTS[i][0]*16+8, T.PLOT_SPOTS[i][1]*16+8);
T.tool = 'can';                                   // player switches tools mid-walk
T.flush();
ok(S().plots.slice(0,3).every(p => p.crop === 'wheat'), 'taps planted even after switching to the can',
   S().plots.slice(0,3).map(p=>p.crop));
ok(S().water === 5, 'no plot was watered by the late switch', S().water);

section('queue survives a full 12-plot sweep');
farm(T.PLOT_MAX); S().coins = 9999;
T.addSeed('wheat', 12); T.tool = 'seed'; T.seedSel = 'wheat';
for(let i = 0; i < 12; i++) T.tapWorld(T.PLOT_SPOTS[i][0]*16+8, T.PLOT_SPOTS[i][1]*16+8);
T.flush();
ok(S().plots.every(p => p.crop === 'wheat'), '12 quick taps all landed',
   S().plots.filter(p=>!p.crop).length + ' empty');

section('buying seeds selects them');
farm(1); S().coins = 500; S().stats.harvests = 10;
T.buySeed('carrot', 1);
ok(T.seedSel === 'carrot', 'shop switches the planting selection to what you bought');

section('hand tool is contextual');
farm(1); T.tool = 'hand';
T.actOnPlot(0);
ok(S().plots[0].crop === 'wheat', 'hand plants when the plot is empty');
ok(S().water === 5, 'hand did not water a fresh plot yet');
S().plots[0].wet = 0;
T.actOnPlot(0);
ok(S().water === 4 && S().plots[0].wet > 0, 'hand waters a dry growing crop');
T.simulate(30, true);
T.actOnPlot(0);
ok(T.goodsOf('wheat') === 1, 'hand harvests when ripe');
ok(T.tool === 'hand', 'hand tool stays selected throughout');

section('pacing: fresh save to a fed chicken, no cheats');
function pace(){
  T.S = T.freshState(); T.tool = 'hand'; T.seedSel = 'wheat';
  till(1);                                   // the first plot is free
  let t = 0, log = {};
  const plots = () => S().plots.length;
  while(t < 90*60){
    // the player: harvest/plant/water every plot, refill, sell, then spend
    for(let i = 0; i < S().plots.length; i++){
      const p = S().plots[i];
      if(p.crop && p.prog >= T.growTime(p)){ T.tool='hand'; T.actOnPlot(i); }
      if(!p.crop && T.seedsOf('wheat') > 0){ T.tool='seed'; T.actOnPlot(i); }
      if(p.crop && p.wet <= 0 && S().water > 0){ T.tool='can'; T.actOnPlot(i); }
    }
    if(S().water <= 0) S().water = T.canMax();            // walked to the well
    // keep one wheat back as chicken feed once there's a bird to feed
    const keepFeed = S().animals.length > 0 && T.goodsOf('wheat') > 0;
    let held = 0;
    if(keepFeed){ held = 1; T.addGood('wheat', -1); }
    if(Object.values(S().inv.goods).some(n => n > 0)) T.sellAll();
    if(held) T.addGood('wheat', held);
    // buy: keep a seed per plot, then land, then a coop + chicken
    while(T.seedsOf('wheat') < plots() && S().coins >= T.CROPS.wheat.seed * 2) T.buySeed('wheat', 1);
    if(!log.plot2 && plots() >= 2) log.plot2 = t;
    if(plots() < T.PLOT_MAX && S().coins > T.plotPrice(plots()) + 40 && !T.hasB('coop')){
      T.startPlace('plot'); T.doPlace(T.PLOT_SPOTS[plots()][0], T.PLOT_SPOTS[plots()][1]); T.endPlace();
    }
    if(!T.hasB('coop') && S().coins >= T.BUILDS.coop.cost + 160){
      T.startPlace('coop'); T.doPlace(14, 3); T.endPlace(); log.coop = t;
    }
    if(T.hasB('coop') && S().animals.length === 0 && S().coins >= T.ANIMALS.chicken.cost){ T.buyAnimal('chicken'); log.chicken = t; }
    if(S().animals.length && S().animals[0].fed <= 0 && T.goodsOf('wheat') >= 1){ T.feedAnimal(S().animals[0]); log.fed = log.fed || t; }
    if(log.fed) break;
    T.stepWorld(1, true); t++;
  }
  return log;
}
const pacing = pace();
log.push('     plot2 ' + Math.round((pacing.plot2||0)/60) + 'm · coop ' + Math.round((pacing.coop||0)/60) +
         'm · chicken ' + Math.round((pacing.chicken||0)/60) + 'm · fed ' + Math.round((pacing.fed||0)/60) + 'm');
ok(pacing.plot2 !== undefined && pacing.plot2 < 5*60, 'second plot inside 5 min', pacing.plot2);
ok(pacing.coop !== undefined && pacing.coop < 30*60, 'coop inside 30 min', pacing.coop);
ok(pacing.fed !== undefined && pacing.fed < 35*60, 'first fed chicken inside 35 min', pacing.fed);

/* ---------------- economy sanity: greedy bot ---------------- */
section('economy: greedy single-crop runs (60 min, 1 plot, watered)');
function sim1(cropId, minutes){
  farm(1);
  S().coins = 0; S().inv.seeds = {}; S().stats.harvests = 999;
  const c = T.CROPS[cropId];
  let coins = 0, seeds = 0, cycles = 0, t = 0, plot = S().plots[0];
  plot.crop = null; plot.prog = 0; plot.wet = 1e9;
  const step = 1;
  let held = 0;
  while(t < minutes*60){
    if(!plot.crop){ coins -= c.seed; seeds++; plot.crop = cropId; plot.prog = 0; plot.cyc = 0; plot.picks = c.picks || 1; }
    plot.wet = 1e9;
    T.stepWorld(step, true); t += step;
    if(plot.crop && plot.prog >= T.growTime(plot)){
      held++; cycles++;
      plot.picks--;
      if(c.regrow && plot.picks > 0){ plot.prog = 0; plot.cyc = 1; }
      else { plot.crop = null; plot.prog = 0; plot.cyc = 0; }
    }
  }
  coins += held * c.sell;
  return {cropId, coins: Math.round(coins), cycles, perMin: +(coins/minutes).toFixed(1)};
}
const econ = T.CROP_IDS.map(id => sim1(id, 60));
log.push(econ.map(e => '     ' + e.cropId.padEnd(11) + ' net ' + String(e.coins).padStart(6) +
  '  (' + e.perMin + '/min, ' + e.cycles + ' picks)').join('\n'));
const tiers = T.CROP_IDS.map(id => ({id, need: T.CROPS[id].need, rate: econ.find(e=>e.cropId===id).perMin}));
let monotone = true, prev = -1e9, worst = null;
for(const t of tiers){ if(t.rate < prev - 0.01){ monotone = false; worst = t.id; } prev = Math.max(prev, t.rate); }
ok(monotone, 'later crops always out-earn earlier ones per minute', worst);
const best = econ.slice().sort((x,y)=>y.perMin-x.perMin)[0];
const second = econ.slice().sort((x,y)=>y.perMin-x.perMin)[1];
ok(best.perMin < second.perMin * 2.2, 'no single crop dominates by >2.2x', [best, second]);
ok(econ.every(e => e.coins > 0), 'every crop is profitable', econ.filter(e=>e.coins<=0));

section('economy: time-to-first-milestones (1 plot, wheat, watered)');
function timeTo(targetCoins){
  farm(1);
  let t = 0, plot = S().plots[0], held = 0, coins = 20;
  plot.crop = 'wheat'; plot.prog = 0; plot.picks = 1; coins -= 0;
  while(coins < targetCoins && t < 4*3600){
    plot.wet = 1e9;
    T.stepWorld(1, true); t++;
    if(plot.crop && plot.prog >= T.growTime(plot)){
      held++; coins += T.CROPS.wheat.sell - T.CROPS.wheat.seed;
      plot.crop = 'wheat'; plot.prog = 0; plot.picks = 1;
    }
  }
  return t;
}
const tCoop = timeTo(200 + 140);
ok(tCoop < 25*60, 'coop + chicken reachable on one wheat plot in <25 min (' + Math.round(tCoop/60) + ' min)', tCoop);
ok(T.CROPS.wheat.grow <= 30, 'first harvest under 30s');

/* ---------------- report ---------------- */
console.log(log.join('\n'));
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
