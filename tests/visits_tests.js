// Visits screen: which visit goes where, and that nothing gets lost.
// Run: node tests/visits_tests.js   (no deps; Node 18+)
const { els, run, ok, finish, crash } = require('./harness');

(async () => {
  run(`currentUser={id:'user-abc',name:'T',email:'t@x.com'};
    homeCoords={lat:35.2271,lng:-80.8431,label:'Base'};
    var T=todayStr();
    var mk=(id,name,time,status,x={})=>({id,num:id,name,addr:id+' Main St, Charlotte, NC',date:T,time,dur:30,type:'wound',cat:Object.keys(catPoints)[0],notes:'',status,phone:'',pay:null,needsDetails:false,coords:{lat:35.2-id*.01,lng:-80.8},...x});
    listSelectedDate=T;`);
  const draw = src => { run(`foldToggled=null;visits=${src};renderList()`); return els['visit-list-container'].innerHTML; };
  const times = (s, w) => s.split(w).length - 1;
  // "today" times only matter relative to now for lateness, so pin far-future/past ones where needed
  const day = `[mk(1,'Ann','08:00','done'),mk(2,'Bob','09:00','skipped'),mk(3,'Cat','10:00','confirmed'),mk(4,'Dee','11:00','pending'),mk(5,'Eve','12:00','pending')]`;

  console.log('Today');
  let h = draw(day);
  const hero = h.slice(0, h.indexOf('list-tools'));
  ok(hero.includes('Next stop, 10:00 AM') && hero.includes('Cat'), 'first open stop is the next stop');
  ok(hero.includes('Confirmed') && !hero.includes('>Confirm<'), 'a confirmed stop says so');
  ok(!h.slice(h.indexOf('list-tools')).includes('Cat'), 'the next stop is not repeated in the list');
  ok(times(h, 'class="visit-row ') === 2, 'the other open stops are rows');
  ok(h.includes('1 done, 1 skipped') && h.includes('Ann, Bob'), 'finished and skipped are folded into one line');
  ok(els['date-strip-sub'].textContent.startsWith('3 to go · home ~'), 'header: stops left and home time');
  run(`handleListClick({target:{closest:()=>({getAttribute:k=>k==='data-action'?'fold':null})}})`);
  ok(times(els['visit-list-container'].innerHTML, 'class="visit-row ') === 4, 'opening the fold shows them');

  console.log('Whole day done');
  h = draw(`[mk(1,'Ann','08:00','done'),mk(2,'Bob','09:00','done')]`);
  ok(h.includes('Route done — 2/2') && times(h, 'class="visit-row ') === 2, 'banner, and the visits are open to see');
  ok(els['date-strip-sub'].textContent.startsWith('All done'), 'header says all done');
  h = draw(`[mk(1,'Ann','08:00','skipped')]`);
  ok(h.includes('1 skipped') && !h.includes('Route done'), 'everything skipped is not "route done"');

  console.log('Other days');
  run(`listSelectedDate='2030-01-02'`);
  h = draw(day.replace(/mk\((\d),'(\w+)','([\d:]+)','(\w+)'\)/g, `mk($1,'$2','$3','$4',{date:'2030-01-02'})`));
  ok(!h.includes('Next stop') && times(h, 'class="visit-row ') === 3, 'no next stop; every open visit is a row');
  run(`listSelectedDate=T`);
  h = draw(`[]`);
  ok(h.includes('Welcome') && els['date-strip-sub'].textContent.startsWith('No visits'), 'new account gets the welcome');

  console.log('Details that must stay visible');
  h = draw(`[mk(1,'Ann','08:00','pending'),mk(2,'Bob','09:00','pending',{needsDetails:true,notes:'Gate 42'}),mk(3,'Cy','07:00','done',{needsDetails:true})]`);
  ok(h.includes('Add details') && h.includes('data-action="edit" data-id="2"'), 'quick-added row opens the form');
  ok(h.includes('1 finished visit needs details') && h.includes('data-id="3"'), 'a finished visit missing details still gets a notice');
  ok(h.includes('Gate 42'), 'notes show on the row');
  ok(/mi · [\d.]+ pts/.test(h), 'miles and points show on the row');
  run(`payMode='ppv'`);
  ok(draw(day).includes('$'), 'pay shows in PPV mode');
  run(`payMode='salaried'`);
  ok(run(`lateText({id:9,date:T,time:'10:00'},{9:new Date(T+'T10:20:00').getTime()})`) === 'Arriving ~10:20 AM', 'late arrival is flagged');
  ok(run(`lateText({id:9,date:T,time:'10:00'},{9:new Date(T+'T10:03:00').getTime()})`) === '', 'a few minutes is not');
  ok(run(`clock12('00:05').join(' ')+'|'+clock12('12:30').join(' ')+'|'+clock12('').join(' ')`) === '12:05 AM|12:30 PM|– ', '12-hour times');

  console.log('Text from people is never markup');
  h = draw(`[mk(1,'<img src=x onerror=1>','08:00','pending',{addr:'<b>1</b>',notes:'<i>n</i>'}),mk(2,'<img src=y>','09:00','pending',{addr:'<b>2</b>',notes:'<i>m</i>'}),mk(3,'<img src=z>','07:00','done')]`);
  ok(!/<img|<b>|<i>/.test(h), 'names, addresses and notes are escaped');

  finish();
})().catch(crash);
