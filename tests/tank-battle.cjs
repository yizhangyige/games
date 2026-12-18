// Requires Playwright and Chrome. From the repo root:
// node tests/tank-battle.cjs tank-battle/index.html test
// Other modes: stress, mobile, live, views, bench, gallery, play.
const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const assert=require('node:assert/strict');
const source=pathToFileURL(path.resolve(process.argv[2]||path.join(__dirname,'../tank-battle/index.html'))).href;
const mode=process.argv[3]||'test';
const output=process.env.TANK_PREVIEWS||require('node:os').tmpdir();
assert.ok(['test','stress','mobile','live','views','bench','gallery','play'].includes(mode));
const save=(name,data)=>require('node:fs').writeFileSync(path.join(output,name+'.png'),Buffer.from(data.split(',')[1],'base64'));
(async()=>{
 const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome',args:['--enable-unsafe-swiftshader']});
 try{
 const page=await browser.newPage(mode==='mobile'
   ?{viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:2}
   :{viewport:{width:1100,height:740},hasTouch:true});
 const errors=[];
 page.on('pageerror',e=>{console.error(e);errors.push(e.message)});
 page.on('console',m=>{if(m.type()==='error'){console.error(m.text());errors.push(m.text())}});
 // Manually step the same physics and render functions, with no real-time frame drift.
 if(mode!=='live')await page.addInitScript(()=>{const f=window.requestAnimationFrame.bind(window);window.requestAnimationFrame=g=>g.name==='loop'?0:f(g)});
 await page.goto(source);
 if(mode==='mobile'){
   await page.locator('#campaign').tap();
   assert.equal(await page.locator('.lv').count(),8);
   await page.locator('.lv').last().tap();
 }else await page.locator('#endless').tap({timeout:30000});
 assert.deepEqual(errors,[]);
 if(mode==='mobile'){
   const client=await page.context().newCDPSession(page);
   const send=async(type,...touchPoints)=>{
     await client.send('Input.dispatchTouchEvent',{type,touchPoints});
     // Chrome may deliver coalesced pointer moves on the next animation frame.
     if(type==='touchMove')await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
   };
   const state=()=>page.evaluate(()=>[direction(),touchFire,game.state]);
   assert.deepEqual(await page.evaluate(()=>[game.level,game.endless]),[7,false]);
   for(const [width,height] of [[390,844],[844,390],[320,568],[568,320],[375,667],[667,375],[360,640],[430,932],[768,1024],[1024,768]]){
     await page.setViewportSize({width,height});
     await page.waitForTimeout(150);
     const pts=await page.evaluate(()=>{
       game.state='playing';render(1/60);
       const a=$('arena').getBoundingClientRect();
       const [d,s,p]=['directions','shoot','pulse'].map(id=>$(id).getBoundingClientRect());
       for(const key of [d,s,p]){
         if(key.left<a.left||key.right>a.right||key.top<a.top||key.bottom>a.bottom)throw Error('Key outside arena');
       }
       if(p.bottom+12>s.top||d.right>=p.left||d.right>=s.left)throw Error('No finger clearance');
       if(d.width<120||s.width<88||p.width<48)throw Error('Small touch target');
       if(portrait!==(innerWidth<=600 && innerHeight>=innerWidth))throw Error('Incorrect screen mode');
       if(portrait){
         if(view.pitch!==77||view.yaw!==0||view.zoom!==100||camera.fov!==22)throw Error('Portrait default view');
         if(a.width!==innerWidth||Math.abs(a.bottom-innerHeight)>1||a.height<innerHeight*.81)throw Error('Unfilled viewport');
         const top=project(312,0,0).y,bottom=project(312,0,624).y;
         if(top<0||bottom>height||bottom-top<height*.9)throw Error('Ground framing');
         if(innerWidth===390 && (Math.abs(a.height-732)>1 || Math.abs(bottom-top-673)>1))throw Error('Reference framing');
         for(const selector of ['#world','#fx','#pad']){
           const r=document.querySelector(selector).getBoundingClientRect();
           if(r.x!==a.x||r.y!==a.y||r.width!==a.width||r.height!==a.height)throw Error('Detached layer '+selector);
         }
         for(const k of [s,d,p]){
           if(k.top-a.y<top||k.bottom-a.y>bottom)throw Error('Control outside playable ground');
         }
         if(getComputedStyle($('shoot').firstElementChild).backgroundColor!=='rgba(0, 0, 0, 0)'||
            getComputedStyle($('directions'),':before').backgroundColor!=='rgba(0, 0, 0, 0)')throw Error('Opaque touch pad');
         if(getComputedStyle($('shoot').querySelector('svg')).opacity!=='0.4')throw Error('Rest opacity');
         if($('camera').offsetWidth||!$('miniMap').offsetWidth)throw Error('HUD layout');
         const boss=$('bossHud'),buff=$('buff'),text=buff.textContent;
         buff.textContent='护盾 3s 冻结 8s 加固 12s 树林隐蔽 连击 ×5';
         boss.hidden=false;
         if(buff.getBoundingClientRect().bottom>boss.getBoundingClientRect().top||
           $('directions').getBoundingClientRect().top!==d.top)throw Error('Boss HUD masks buffs or moves controls');
         boss.hidden=true;buff.textContent=text;
       }else if(camera.fov!==30 || $('miniMap').offsetWidth)throw Error('Portrait settings leaked');
       return [...document.querySelectorAll('#directions button'),$('shoot'),$('pulse'),$('pause')].map((b,id)=>{
         const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
         if(r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight||!b.contains(document.elementFromPoint(x,y)))
           throw Error('Unreachable control '+b.outerHTML.slice(0,80)+' at '+innerWidth+'x'+innerHeight);
         return {x,y,id:id+1};
       });
     });
     const [up,left,,right,fire,emp]=pts;
     const center={x:up.x,y:left.y,id:up.id};
     const camera=await page.evaluate(()=>({...view}));
     if(width<=600&&height>=width){
       await page.locator('#miniMap').tap();
       assert.ok(await page.evaluate(()=>{
         render(1/60);
         const m=$('fullMap').getBoundingClientRect();
         const pixels=overviewCtx.getImageData(0,0,512,512).data;
         return Math.abs(m.height-m.width)<1&&m.width>innerWidth*.65&&m.bottom+6<$('pulse').getBoundingClientRect().top&&
           pixels.some((c,i)=>i%4===0&&c>120)&&$('mapToggle').getAttribute('aria-expanded')==='true';
       }));
       await send('touchStart',up,fire);assert.deepEqual(await state(),[0,true,'playing']);
       await page.waitForFunction(()=>getComputedStyle($('shoot').querySelector('svg')).opacity==='0.78',null,{timeout:2000});
       await send('touchCancel');
       await page.locator('#fullMap').tap();
       assert.ok(await page.locator('#fullMap').isHidden());
       await page.locator('#mapToggle').tap();
       assert.ok(await page.locator('#fullMap').isVisible());
       await page.locator('#mapToggle').tap();
     }
     await send('touchStart',up,fire);
     assert.deepEqual(await state(),[0,true,'playing']);
     // A slight diagonal drift keeps the old direction. Cross the threshold to turn.
     await send('touchMove',{...center,x:center.x+25,y:center.y-23},fire);
     assert.deepEqual(await state(),[0,true,'playing']);
     await send('touchMove',{...right,id:up.id},{...emp,id:fire.id});
     assert.deepEqual(await state(),[1,true,'playing']);
     assert.deepEqual(await page.evaluate(()=>[game.pulse,fingers.size,{...view}]),[0,0,camera]);
     await send('touchMove',center,fire);
     assert.deepEqual(await state(),[-1,true,'playing']);
     await send('touchMove',{...right,id:up.id},fire);
     assert.deepEqual(await state(),[1,true,'playing']);
     const fired=await page.evaluate(()=>{
       const n=game.stats.shots;
       for(let i=0;i<45;i++)update(1/120);
       render(1/30);return game.stats.shots>n;
     });
     assert.ok(fired);
     await send('touchCancel');
     assert.deepEqual(await state(),[-1,false,'playing']);
     await send('touchStart',pts[1],pts[2]);assert.deepEqual(await state(),[2,false,'playing']);
     await send('touchEnd',pts[2]);assert.deepEqual(await state(),[3,false,'playing']);
     await send('touchEnd');
     await send('touchStart',fire,{...fire,id:8,x:fire.x+16});
     await send('touchEnd',fire);assert.deepEqual(await state(),[-1,true,'playing']);
     await send('touchEnd');assert.deepEqual(await state(),[-1,false,'playing']);
     // Sliding out of EMP cancels it permanently, even when re-entering on release.
     await send('touchStart',emp);
     await send('touchMove',{...fire,id:emp.id});
     await send('touchMove',emp);
     await send('touchEnd');
     assert.deepEqual(await page.evaluate(()=>[game.pulse,touchFire]),[0,false]);
     await send('touchStart',emp);
     assert.equal(await page.evaluate(()=>game.pulse),0);
     await send('touchCancel');
     assert.equal(await page.evaluate(()=>game.pulse),0);
     await page.locator('#pulse').tap();
     assert.ok(await page.evaluate(()=>game.pulse>0 && $('pulse').classList.contains('cooling')));
     await send('touchStart',emp);
     await page.evaluate(()=>{game.pulse=0;updateHUD()});
     await send('touchEnd');
     assert.ok(await page.evaluate(()=>!game.pulse&&$('pulse').classList.contains('ready')));
     await send('touchStart',up,fire);
     await page.keyboard.press('p');
     assert.deepEqual(await state(),[-1,false,'paused']);
     await send('touchCancel');
     await page.getByText('继续战斗',{exact:true}).tap();
     await page.locator('#pause').tap();assert.deepEqual(await state(),[-1,false,'paused']);
     if(width<=600&&height>=width){
       for(const sel of ['#camera','#phoneAudio .bgm','#phoneAudio .sound','#pitch','#yaw','#zoom']){
         assert.ok(await page.locator(sel).isVisible(),sel);
       }
       await page.locator('#topview').tap();
       assert.equal(await page.evaluate(()=>view.pitch),90);
       await page.locator('#reset').tap();
       assert.deepEqual(await page.evaluate(()=>({...view})),camera);
     }
     await page.getByText('继续战斗',{exact:true}).tap();
     await page.locator('#pause').tap();await page.getByText('重新开始',{exact:true}).tap();
     assert.deepEqual(await state(),[-1,false,'intro']);
     console.log(width,height,'campaign, drag, simultaneous fire, release, pulse, pause, restart ok');
   }
   const [a,b,fire]=await page.evaluate(()=>{
     game.state='playing';changeView({zoom:100});
     const rect=$('arena').getBoundingClientRect(),k=$('shoot').getBoundingClientRect();
     return [{x:rect.x+250,y:rect.y+200,id:1},{x:rect.x+400,y:rect.y+200,id:2},
       {x:k.x+k.width/2,y:k.y+k.height/2,id:3}];
   });
   await send('touchStart',a,b);
   await send('touchMove',a,{...b,x:b.x+30});
   assert.equal(await page.evaluate(()=>view.zoom),120);
   await send('touchStart',a,{...b,x:b.x+30},fire);
   await send('touchMove',a,b,fire);
   assert.deepEqual(await page.evaluate(()=>[view.zoom,touchFire,fingers.size]),[120,true,0]);
   await send('touchCancel');
   // The loop is stopped. A press and release between ticks must still register once.
   await send('touchStart',fire);
   await send('touchEnd');
   assert.equal(await page.evaluate(()=>{
     const before=game.stats.shots;
     update(1/120);
     if(touchFire||fireTap)throw Error('stuck fire after a tap');
     return game.stats.shots-before;
   }),1);
   await send('touchStart',fire);
   await send('touchCancel');
   assert.equal(await page.evaluate(()=>fireTap||touchFire),false);
   await send('touchStart',fire);
   await page.setViewportSize({width:390,height:844});
   await page.waitForFunction(()=>!touchFire&&controls.size===0);
   await send('touchCancel');
   assert.deepEqual(await page.evaluate(()=>({...view})),{pitch:77,yaw:0,zoom:100});
   assert.equal(await page.evaluate(()=>JSON.parse(localStorage.armorCamera).zoom),120);
   // Test overlap in screen coordinates. With a tracking camera a given map column
   // can be under different controls depending on the previous camera position.
   const fades=()=>page.evaluate(()=>{
     game.shake=0;game.shakeX=0;game.shakeZ=0;
     render(1/60);
     function ground(id){
       const {x,y}=controlBounds.find(k=>k.el.id===id);
       const ray=new THREE.Vector3(2*x/width-1,1-2*y/height,0).unproject(camera).sub(camera.position);
       return ray.multiplyScalar((18-camera.position.y)/ray.y).add(camera.position);
     }
     const player=game.player,saved=[player.x,player.y];
     const faded=[];
     for(const id of ['directions',null,'shoot']){
       const target=id?ground(id):{x:focusX,z:312};
       player.x=target.x-18;player.y=target.z-18;
       fadeControls();
       faded.push([...document.querySelectorAll('#pad .nearby')].map(el=>el.id));
     }
     [player.x,player.y]=saved;
     if(portrait){
       const tank=ground('directions'),bullet=ground('pulse');
       game.enemies.push({x:tank.x-18,y:tank.z-18});
       game.bullets.push({x:bullet.x-2,y:bullet.z-2,size:4,height:18});
       fadeControls();
       if(!directions.classList.contains('nearby')||!pulseKey.classList.contains('nearby'))throw Error('Threat under control');
       game.enemies.pop();game.bullets.pop();fadeControls();
       if(directions.classList.contains('nearby')||pulseKey.classList.contains('nearby'))throw Error('Stuck fade');
     }
     return faded;
   });
   assert.deepEqual(await fades(),[['directions'],[],['shoot']]);
   await page.evaluate(()=>{
     const p=game.player,initial=focusX;
     for(let row=0;row<13;row++){
       p.y=row*48+6;updateCamera(1/60);
       if(focusZ!==312||Math.abs(focusX-initial)>1)throw Error('Unexpected camera drift');
     }
     for(const col of [0,12,6]){
       p.x=col*48+6;
       for(let i=0;i<60;i++){
         updateCamera(1/60);camera.updateMatrixWorld();
         const pos=project(p.x+18,18,p.y+18);
         if(pos.x<15||pos.x>width-15||pos.y>height-15)throw Error('Lost player at col '+col);
       }
       if(col===0&&focusX>190||col===12&&focusX<430)throw Error('No horizontal follow');
     }
   });
   const pair=[{id:1,x:120,y:320},{id:2,x:270,y:320}];
   await send('touchStart',...pair);
   await send('touchMove',pair[0],{...pair[1],x:300});await send('touchEnd');
   assert.equal(await page.evaluate(()=>view.zoom),120);
   await page.locator('#pause').tap();await page.locator('#reset').tap();
   await page.setViewportSize({width:768,height:1024});
   await page.waitForFunction(()=>!portrait&&$('camera').closest('aside'));
   assert.equal(await page.evaluate(()=>view.zoom),120);
   await page.getByText('继续战斗',{exact:true}).tap();
   await page.evaluate(()=>changeView({pitch:90,yaw:0,zoom:100}));
   assert.deepEqual(await fades(),[['directions'],[],['shoot']]);
   console.log('projection, tracking, live map, camera isolation, rotation, pinch and control fading ok');
 }
 if(mode==='stress'){
   console.log(await page.evaluate(()=>{
     const report={rounds:0,steps:0,shots:0,respawns:0,peakEnemies:0,bossVolleys:0,restarts:0};
     const verify=(ok,what)=>{if(!ok)throw Error(what+' at '+JSON.stringify(report));};
     let seed=13023;
     Math.random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
     Sound.on=false;
     renderer.setPixelRatio(1);renderer.setSize(400,300,false);sunLight.shadow.mapSize.set(512,512);
     const fire=fireBossVolley;
     fireBossVolley=(...args)=>{report.bossVolleys++;return fire(...args)};
     for(const diff of ['easy','normal','hard'])for(let level=0;level<8;level++){
       difficulty=diff;report.rounds++;
       game.endless=diff==='hard';game.round=game.endless?15:1;
       game.fireLevel=level%4;game.lives=99;game.magnet=level%3;game.heSplash=level%3;
       enterLevel(level);game.state='playing';
       if(game.endless)spawnBoss();
       const start=game.stats.shots;
       const ticks=[8,4,2,1][level%4]; // 15, 30, 60 and 120 Hz poses
       for(let i=0;i<120*40;i++){
         if(i%120===0){
           release();held.add('Space');held.add(['ArrowUp','ArrowLeft','ArrowRight','ArrowDown'][Math.floor(Math.random()*4)]);
           if(i%1200===0){pulse();spawnPowerup();}
         }
         if(i%480===0)game.baseHP=3;
         if(game.state!=='playing'){
           enterLevel(level);game.state='playing';report.restarts++;
         }
         const before=game.player;update(1/120);report.steps++;
         if(before!==game.player)report.respawns++;
         if(i%ticks!==0)continue;
         const units=[game.player,...game.enemies];
         report.peakEnemies=Math.max(report.peakEnemies,game.enemies.length);
         for(const t of units){
           if(t.dead)continue;
           syncTankMesh(t,ticks/120);
           verify(t.bulletsAlive===game.bullets.filter(b=>b.owner===t).length,'bullet counter');
           for(const gun of t.mesh.userData.barrels){
             const v=gun.tip.getWorldPosition(new THREE.Vector3());
             verify(Number.isFinite(v.x+v.y+v.z),'non-finite muzzle');
             const tile=game.grid[Math.floor(v.z/TILE)]?.[Math.floor(v.x/TILE)];
             verify(tile!==undefined&&![T.BRICK,T.BASE,T.STEEL].includes(tile),'muzzle in obstacle '+t.type);
           }
         }
         for(const b of game.bullets)verify(b.life>0&&b.mesh.parent===scene&&Number.isFinite(b.x+b.y+b.height),'invalid bullet');
         if(i%1200===0)render(1/60);
       }
       report.shots+=game.stats.shots-start;
     }
     verify(report.shots>1000&&report.bossVolleys>0,'insufficient firing coverage');
     // Warm up each theme, then compare identical, clean levels after resets.
     let initial;
     for(let i=0;i<32;i++){
       enterLevel(i%8);render(1/60);
       verify(!game.bullets.length&&!game.turrets.length&&!game.dying.length&&!game.particles.length,'stale objects');
       if(i%8===7){
         const sample=JSON.stringify([scene.children.length,renderer.info.memory.geometries,renderer.info.memory.textures]);
         if(initial)verify(sample===initial,'resource growth '+initial+' -> '+sample);
         initial=sample;
       }
     }
     return {...report,resets:32,stableResources:initial};
   }));
 }
 if(mode==='live'){
   await page.waitForFunction(()=>game.state==='playing',{},{timeout:25000});
   await page.keyboard.down('Space');
   await page.keyboard.down('ArrowUp');
   await page.waitForFunction(()=>game.stats.shots>=2&&game.spawnCount>0);
   await page.keyboard.up('ArrowUp');
   await page.keyboard.down('ArrowLeft');
   await page.waitForTimeout(420);
   await page.keyboard.up('ArrowLeft');
   await page.keyboard.up('Space');
   await page.keyboard.press('v');
   await page.waitForTimeout(300);
   const stats=await page.evaluate(()=>({state:game.state,shots:game.stats.shots,entered:game.spawnCount,
     visible:game.player.mesh.visible,ammo:game.player.bulletsAlive,live:game.bullets.filter(b=>b.owner===game.player).length}));
   assert.equal(stats.state,'playing');assert.ok(stats.visible);assert.equal(stats.ammo,stats.live);
   console.log(stats);
 }
 if(mode==='gallery'){
   const shots=await page.evaluate(()=>{
     game.grid.forEach(row=>row.fill(T.EMPTY));
     clear3DBoard();weatherGroup.visible=false;game.enemies=[];
     renderer.setPixelRatio(1);renderer.setSize(1200,610,false);
     const center=new THREE.Vector3(312,14,320),arr=[];
     const cam=new THREE.OrthographicCamera(-195,195,99.125,-99.125,1,2000);
     for(let i=0;i<10;i++){
       const type=['player','player','player','player','basic','fast','power','armor','elite','boss'][i];
       const s=type==='boss'?44:36;
       let t=makeTank(312+(i%5-2)*75-s/2,312+(i<5?-49:49)-s/2,2,type,i<4);
       if(i<4)t.level=i;
       t.invincible=0;
       syncTankMesh(t,.016);
       t.mesh.rotation.y=i===0?Math.PI:Math.PI-.55;
       arr.push(t);
     }
     const images=[];
     for(const a of [.68,1.47]){
       cam.position.set(312,15+700*Math.sin(a),312+700*Math.cos(a));cam.lookAt(center);
       renderer.render(scene,cam);images.push(canvas.toDataURL());
     }
     return images;
   });
   for(let i=0;i<shots.length;i++)save('tank-gallery'+i,shots[i]);
 }
 if(mode==='test'){
  const out=await page.evaluate(()=>{
    let checks=0,shots=0,maxOffset=0,maxAngle=0,walls=0;
    function check(ok,why){checks++;if(!ok)throw Error(why)}
    function bounds(m){m.updateWorldMatrix(true,true);return new THREE.Box3().setFromObject(m,true)}
    const step=1/120;
    Sound.on=false;
    function empty(){
      clear3DBoard();game.grid.forEach(r=>r.fill(T.EMPTY));game.tileHP.forEach(r=>r.fill(0));
      Object.assign(game,{state:'playing',bullets:[],particles:[],enemies:[],powerups:[],spawnTimer:999,hitstop:0,
        freezeTimer:0,shovelTimer:0,hasBoss:false,destroyed:0,player:makeTank(70,70,0,'player',true)});
      release();
    }
    function unit(type,dir=0,x=312,z=312){
      const player=typeof type==='number',size=type==='boss'?44:36;
      const t=makeTank(x-size/2,z-size/2,dir,player?'player':type,player);
      if(player){game.player=t;t.level=type;t.invincible=0;}else game.enemies.push(t);
      syncTankMesh(t,1/60);return t;
    }
    const types=[0,1,2,3,'basic','power','armor','fast','elite','boss'];
    const at=(b)=>new THREE.Vector3(b.x+b.size/2,b.height,b.y+b.size/2);
    function inspect(t,count,label){
      const first=game.bullets.length,firstParticle=game.particles.length;
      if(t.isBoss)fireBossVolley(t,count);else tryFire(t);
      const fired=game.bullets.slice(first);
      check(fired.length===count,label+' count');
      const guns=t.mesh.userData.barrels;
      const flashes=game.particles.slice(firstParticle).filter(p=>p.flash);
      check(flashes.length===(t.isBoss?2:1),label+' flash count');
      for(const bullet of fired){
        shots++;
        const p=at(bullet),delta=Math.min(...guns.map(g=>g.tip.getWorldPosition(new THREE.Vector3()).distanceTo(p)));
        maxOffset=Math.max(maxOffset,delta);
        check(delta<.001,label+' spawn offset '+delta);
        check(flashes.some(f=>f.mesh.position.distanceTo(p)<.001),label+' flash');
        const barrel=guns.find(g=>g.tip.getWorldPosition(new THREE.Vector3()).distanceTo(p)<.001);
        const lip=barrel.slide.children.filter(m=>m.isMesh);
        const point=new THREE.Vector3();let depth=Infinity;
        for(const m of lip)for(let i=0;i<m.geometry.attributes.position.count;i++){
          point.fromBufferAttribute(m.geometry.attributes.position,i);depth=Math.min(depth,point.z);
        }
        check(Math.abs(depth-barrel.tip.position.z)<.001,label+' muzzle outside rim');
        const axis=barrel.tip.getWorldDirection(new THREE.Vector3()).negate();
        const angle=axis.angleTo(new THREE.Vector3(bullet.vx,0,bullet.vy));
        if(!t.isBoss||bullet===fired[Math.floor(count/2)])maxAngle=Math.max(maxAngle,angle*180/Math.PI);
        const spread=count===5?.17:.22;
        check(Math.abs(angle-Math.abs(fired.indexOf(bullet)-Math.floor(count/2))*spread)<1e-5,label+' angle '+angle);
      }
      return fired;
    }
    for(const type of types)for(let dir=0;dir<4;dir++){
      empty();const t=unit(type,dir),ud=t.mesh.userData;
      const label=type+' dir '+dir;
      const box=bounds(ud.chassis);
      check(box.min.x>=t.x&&box.min.z>=t.y&&box.max.x<=t.x+t.size&&box.max.z<=t.y+t.size,label+' chassis size');
      check(Math.abs(box.min.y-ROAD_Y)<.15,label+' ground clearance '+box.min.y);
      const a=inspect(t,t.isBoss?3:1,label);
      if(ud.barrels.length===2){
        t.cool=0;const b=inspect(t,t.isBoss?5:1,label+' repeat');
        check(at(a[Math.floor(a.length/2)]).distanceTo(at(b[Math.floor(b.length/2)]))>6,label+' barrels');
      }
      syncTankMesh(t,1/60);check(Math.abs(bounds(ud.chassis).min.y-ROAD_Y)<.15,label+' recoil');
      for(const turn of [1,2,3]){
        empty();const obj=unit(type,dir);obj.dir=(dir+turn)%4;
        inspect(obj,obj.isBoss?3:1,label+' turn '+turn);
        syncTankMesh(obj,1/60);
        check(Math.abs(shortAngleDiff(obj.gunYaw,TANK_ROT[obj.dir]))<1e-5,label+' recoil yaw');
      }
      for(const tile of [T.STEEL,T.BRICK,T.BASE]){
        empty();const d=DIRS[dir],r=6+d.y,c=6+d.x,sz=type==='boss'?44:36;
        game.grid[r][c]=tile;game.tileHP[r][c]=2;
        const obj=unit(type,dir,312+d.x*(24-sz/2),312+d.y*(24-sz/2));
        const gun=obj.mesh.userData.barrels[0],pos=gun.tip.getWorldPosition(new THREE.Vector3());
        check((pos.x-312)*d.x+(pos.z-312)*d.y<24,label+' through wall');
        const bullets=inspect(obj,obj.isBoss?5:1,label+' wall');
        for(const b of bullets){
          const hit=traceBullet(b,.08);
          check(hit.row===r&&hit.col===c,label+' wall skipped '+JSON.stringify(hit));
        }
        walls++;
      }
    }
    let rot=0;
    for(let i=1;i<=100;i++){
      const a=shortAngleDiff(rot,TANK_ROT[(4-i%4)%4]);check(Math.abs(a-Math.PI/2)<1e-6,'long turn');rot+=a;
    }
    for(const type of ['elite','boss']){
      empty();const t=unit(type);t.warning=.001;t.rage=t.isBoss;t.returnDir=1;
      for(let j=0;j<35&&(t.warning>0||t.burstLeft);j++)ai(t,game.player,step);
      check(game.bullets.length===(t.isBoss?10:2)&&game.bullets.every(b=>b.dir===0),'burst direction '+type);
      check(t.dir===1,'restore after burst');
      const turret=t.mesh.userData.turret,scale=t.mesh.scale.x;
      destroyEnemy(t);check(turret.parent===scene&&game.turrets.length===1,'detach');
      check(game.dying[0].mesh.children.indexOf(turret)===-1&&turret.scale.x===scale,'duplicate turret');
      for(let i=0;i<180;i++)update(step);
      check(!game.turrets.length&&!game.dying.length,'debris cleanup');
    }
    for(const [lv,tile,expected] of [[0,T.BRICK,T.BRICK],[2,T.BRICK,T.EMPTY],[0,T.STEEL,T.STEEL],[3,T.STEEL,T.EMPTY]]){
      empty();const t=unit(lv,0,312,306);game.grid[5][6]=tile;game.tileHP[5][6]=2;
      tryFire(t);for(let i=0;i<4;i++)update(step);
      check(game.grid[5][6]===expected&&!game.bullets.length&&t.bulletsAlive===0,'damage '+lv+'/'+tile);
      if(lv===0&&tile===T.BRICK)check(game.tileHP[5][6]===1,'cracked brick');
    }
    empty();let p=unit(3,2,312,510);game.grid[11][6]=T.BRICK;game.tileHP[11][6]=2;
    tryFire(p);update(step);check(game.tileHP[11][6]===2,'friendly wall');
    empty();p=unit(0,0,312,330);const e=unit('basic',2,312,294);game.freezeTimer=5;
    tryFire(p);update(step);check(e.dead&&p.bulletsAlive===0,'point blank');
    empty();p=unit(0,0,312,440);const target=unit('basic',2,312,190);game.freezeTimer=5;
    tryFire(p);tryFire(target);for(let i=0;i<48;i++)update(step);
    check(!game.bullets.length&&!target.dead&&!p.bulletsAlive&&!target.bulletsAlive,'intercept');
    empty();p=unit(0);for(let i=1;i<=3;i++){
      applyPowerup({type:'star'});syncTankMesh(p,.016);
      check(p.mesh.userData.lv===i&&p.mesh.userData.barrels.length===(i>=2?2:1),'upgrade');
    }
    empty();p=unit(0,0,5*48-16,11*48+24);
    applyPowerup({type:'shovel'});check(game.grid[11][5]===T.EMPTY,'wall overlap');
    p.x-=15;fortifyWalls();check(game.grid[11][5]===T.STEEL,'wall restore');
    empty();for(let j=0;j<12;j++)spawnPowerup();
    check(new Set(game.powerups.map(o=>o.x+','+o.y)).size===12,'pickup overlap');
    check(game.powerups.every(o=>(o.x+PICKUP/2)%48===24&&(o.y+PICKUP/2)%48===24),'pickup origin');
    // Mid-lane, opposed, boundary and corner contacts.
    for(const dir of [0,1,2,3]){
      const d=DIRS[dir];
      empty();
      const a=unit(3,dir),b=unit('elite',(dir+2)%4,312+60*d.x,312+60*d.y);
      syncTankMesh(a,1/60);
      const tips=t=>t.mesh.userData.barrels.map(g=>g.tip.getWorldPosition(new THREE.Vector3()));
      const forward=p=>(p.x-312)*d.x+(p.z-312)*d.y;
      check(Math.max(...tips(a).map(forward))<Math.min(...tips(b).map(forward)),'opposing guns');
      empty();
      const edge=unit(1,dir,312+294*d.x,312+294*d.y);
      const shot=inspect(edge,1,'boundary')[0];
      check(traceBullet(shot,.08).border,'arena boundary');
      empty();
      const corner=unit(3,dir,312+6*d.x+5*d.y,312+6*d.y-5*d.x);
      game.grid[6+d.y][6+d.x]=T.STEEL;
      game.grid[6-d.x][6+d.y]=T.BRICK;
      corner.dir=(dir+3)%4;
      for(let f=0;f<24;f++){
        syncTankMesh(corner,1/60);
        const bb=bounds(corner.mesh.userData.chassis);
        check(bb.min.x>288&&bb.min.z>288&&bb.max.x<336&&bb.max.z<336,'corner rotation clearance');
        check(tips(corner).every(q=>q.x>288&&q.z>288&&q.x<336&&q.z<336),'corner gun clearance');
      }
    }
    for(let fps of [15,30,60,120]){
      empty();
      const t=unit(2);
      held.add('ArrowRight');held.add('Space');
      for(let i=0;i<120/fps;i++)update(step);
      syncTankMesh(t,1/fps);
      const shell=game.bullets[0];
      check(shell&&shell.vx>0&&shell.vy===0&&Math.abs(t.gunYaw+Math.PI/2)<1e-5,'instant fire '+fps);
      release();
    }
    empty();
    const atBase=unit('basic',2,312,540);
    game.grid[12][6]=T.BASE;game.baseHP=1;game.baseAlive=true;
    tryFire(atBase);update(step);update(step);
    check(!game.baseAlive&&game.state==='gameover','base destruction');
    for(const part of game.tileGroups[12][6].children)check(Math.abs(bounds(part).min.y-ROAD_Y)<1e-5,'rubble height');
    $('veil').hidden=true;game.baseHP=3;game.baseAlive=true;
    empty();
    const powered=unit(1);game.lives=3;
    applyPowerup({type:'helmet'});syncTankMesh(powered,1/60);
    check(powered.mesh.userData.shield.visible,'shield');
    applyPowerup({type:'life'});check(game.lives===4,'life');
    applyPowerup({type:'timer'});check(game.freezeTimer>=9,'freeze');
    const victim=unit('power',0,180,180);
    applyPowerup({type:'grenade'});check(victim.dead,'grenade');
    powered.invincible=0;hitPlayer(0,1);
    check(game.lives===3&&game.player!==powered&&game.player.level===powered.level,'respawn');
    for(let k=0;k<8;k++){
      game.endless=false;enterLevel(k);game.state='playing';
      check(game.grid[12][6]===T.BASE&&game.tileGroups[12][6].userData.baseHalo,'HQ');
      check(game.grid.length===13&&game.grid.every(row=>row.length===13),'level dimensions');
      for(let r=0;r<13;r++)for(let c=0;c<13;c++){
        const obj=game.tileGroups[r][c];
        check(!!obj===(game.grid[r][c]!==T.EMPTY),'tile mismatch');
        if(game.grid[r][c]===T.ICE)check(Math.abs(bounds(obj).max.y-ROAD_Y)<.1,'ice level');
      }
      held.add('Space');for(let j=0;j<340;j++){
        if(j%85===0){held.clear();held.add('Space');held.add(['ArrowUp','ArrowRight','ArrowDown','ArrowLeft'][j/85]);}
        update(step);
        if(j%4===0)for(const u of [game.player,...game.enemies])syncTankMesh(u,1/30);
      }
      check(game.spawnCount>0&&game.stats.shots>0,'live map '+k);
      release();
    }
    game.endless=true;game.round=5;enterLevel(0);
    spawnBoss();check(game.hasBoss&&game.bossSpawned,'endless boss');
    return {checks,shots,maxOffset,maxAngle,walls,levels:8};
  });
  console.log(out);
  await page.evaluate(()=>{game.state='playing';release();});
  const c=await page.context().newCDPSession(page);
  const touch=(type,...touchPoints)=>c.send('Input.dispatchTouchEvent',{type,touchPoints});
  const state=()=>page.evaluate(()=>[direction(),touchFire]);
  for(const [width,height] of [[390,844],[844,390],[320,568],[568,320]]){
    await page.setViewportSize({width,height});
    await page.waitForTimeout(130);
    const pts=await page.evaluate(()=>[...document.querySelectorAll('#directions button,#shoot')].map((b,id)=>{
      let r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,id}
    }));
    for(let i of [0,1,2,3]){
      await touch('touchStart',pts[i]);assert.deepEqual(await state(),[[0,3,2,1][i],false]);
      await touch('touchEnd');assert.deepEqual(await state(),[-1,false]);
    }
    await touch('touchStart',pts[0],pts[4]);assert.deepEqual(await state(),[0,true]);
    await touch('touchCancel');assert.deepEqual(await state(),[-1,false]);
    console.log(width,height,'touch ok');
  }
 }
 if(mode==='views'||mode==='bench'){
   const result=await page.evaluate(mode=>{
     // Fixed raster size for comparing two builds on the same machine.
     Sound.on=false;renderer.setPixelRatio(1);renderer.setSize(640,520,false);camera.aspect=640/520;camera.updateProjectionMatrix();
     sunLight.shadow.mapSize.set(1024,1024);
     const gl=renderer.getContext(),pixel=new Uint8Array(4);
     function draw(){
       const begin=performance.now();
       render(1/60);
       gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
       return performance.now()-begin;
     }
     if(mode==='bench'){
       const data=[];
       for(let repeat=0;repeat<3;repeat++){
         enterLevel(0);game.state='playing';
         for(const [i,type] of ['basic','fast','power','elite','armor','boss'].entries()){
           const t=makeTank(6+i*96,198,2,type,false);game.enemies.push(t);
         }
         game.player.level=3;
         draw();const times=[];
         for(let k=0;k<7;k++){
           game.time+=1/60;
           for(const t of game.enemies)t.track+=.5;
           times.push(draw());
         }
         data.push({calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,geometries:renderer.info.memory.geometries,
           textures:renderer.info.memory.textures,frameMs:times.sort((a,b)=>a-b)[3]});
       }
       return {data};
     }
     const shots=[];
     for(let i=0;i<8;i++){
       game.endless=false;enterLevel(i);game.state='playing';game.player.invincible=0;
       for(let j=0;j<3;j++)spawnEnemy();
       for(const t of game.enemies)t.signal=0;
       if(i===3){
         ['star','life','helmet','shovel','grenade','timer'].forEach((type,k)=>{
           spawnPowerup();game.powerups[k].type=type;
         });
       }
       for(const v of VIEW_PRESETS){
         Object.assign(view,v);draw();
         if(v.pitch===54)shots.push(canvas.toDataURL());
       }
     }
     clear3DBoard();weatherGroup.visible=false;game.enemies=[];
     game.grid.forEach(r=>r.fill(T.EMPTY));game.spawnTimer=999;
     Object.assign(game,{bullets:[],particles:[],powerups:[],state:'playing'});
     renderer.setSize(960,460,false);
     const t=game.player=makeTank(294,294,1,'player',true);t.invincible=0;t.level=3;
     syncTankMesh(t,1/60);tryFire(t);
     const cam=new THREE.OrthographicCamera(-62,62,29.71,-29.71,1,2000);
     for(let j=0;j<24;j++){
       update(1/120);
       if(j===2||j===3||j===23){
         render(1/60);
         cam.position.set(332+(j===2?228:0),j===2?400:105,910);cam.lookAt(332,16,312);
         renderer.render(scene,cam);shots.push(canvas.toDataURL());
       }
     }
     for(let k=0;k<12;k++){
       t.dir=k%4;syncTankMesh(t,.05);
       const a=k*Math.PI/6;
       cam.position.set(312+620*Math.sin(a),255,312+620*Math.cos(a));cam.lookAt(312,18,312);renderer.render(scene,cam);
       if(!t.mesh.matrixWorld.elements.every(Number.isFinite))throw Error('invalid transform');
     }
     return {shots};
   },mode);
   if(result.data)console.log(result.data);
   if(result.shots)result.shots.forEach((img,i)=>save('tank-view'+i,img));
 }
 if(mode==='play'){
   console.log(await page.evaluate(()=>{
     game.state='playing';game.player.invincible=0;game.player.level=3;
     held.add('Space');for(let i=0;i<18;i++)update(1/120);held.clear();
     render(1/60);return {calls:renderer.info.render.calls,tri:renderer.info.render.triangles};
   }));
   await page.screenshot({path:path.join(output,'tank-play.png')});
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
