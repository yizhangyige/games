// Run with Playwright and Chrome: node tests/tank-audio.cjs [local file or Pages URL]
const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const assert=require('node:assert/strict');
const target=process.argv[2]||path.resolve(__dirname,'../tank-battle/index.html');
const url=/^https?:/.test(target)?target:pathToFileURL(path.resolve(target)).href;

(async()=>{
  const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome',args:['--enable-unsafe-swiftshader']});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(8000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    // Advance game time manually while keeping the real audio clock alive.
    await page.addInitScript(()=>{
      const frame=requestAnimationFrame.bind(window);
      window.requestAnimationFrame=cb=>cb.name==='loop'?0:frame(cb);
    });
    await page.goto(url);
    const mode=expected=>page.waitForFunction(name=>Sound.band?.mode===name,expected);
    const tap=selector=>page.locator(selector).tap();
    assert.equal(await page.evaluate(()=>Sound.ctx),null);
    await tap('#campaign');await mode('menu');
    await tap('.lv:first-child');await mode('intro');
    const timer=await page.evaluate(()=>{game.introTimer=.001;update(1/120);return Sound.timer});
    await mode('battle');
    await page.waitForFunction(()=>Sound.band.step>=2);
    await tap('#pause');await mode('silent');
    for(const [id,value] of [['musicVolume',53],['fxVolume',32]]){
      await page.locator('#'+id).fill(String(value));
    }
    await tap('#phoneAudio .bgm');
    await tap('#panelBody .action:first-of-type');
    assert.deepEqual(await page.evaluate(()=>[game.state,Sound.on,Sound.bgmOn,Sound.band.mode]),['playing',true,false,'silent']);
    await page.keyboard.press('b');await mode('battle');
    await page.keyboard.press('m');await mode('silent');
    await page.keyboard.press('m');await mode('battle');
    assert.equal(await page.evaluate(()=>Sound.timer),timer);
    await page.waitForFunction(()=>Math.abs(Sound.music.gain.value-.53)<.002&&Math.abs(Sound.fx.gain.value-.32)<.002);
    await page.evaluate(()=>{
      spawnBoss();game.enemies.find(e=>e.isBoss).rage=true;
    });
    await page.waitForFunction(()=>Sound.band.boss&&Sound.band.rage);
    await page.evaluate(()=>{
      game.state='stageclear';Sound.finish(false);
    });
    await mode('clear');
    await page.evaluate(()=>mod());await mode('mod');
    await page.evaluate(()=>{game.state='stageclear';Sound.finish(true);showEnd(true)});
    await mode('victory');
    await page.evaluate(()=>{game.state='gameover';Sound.gameOver();showEnd(false)});
    await mode('loss');
    await page.reload();
    assert.deepEqual(await page.evaluate(()=>[Sound.musicVolume,Sound.fxVolume,Sound.ctx]),[.53,.32,null]);
    console.log('Unlock, stage, mute, pause, independent volume persistence, boss, results OK');

    // Render the actual score, including all arrangements, without routing to speakers.
    const report=await page.evaluate(async()=>{
      const rate=24000;
      const stats=buffer=>{
        let peak=0,total=0;
        for(let j=0;j<buffer.numberOfChannels;j++){
          const data=buffer.getChannelData(j);
          for(const v of data){peak=Math.max(Math.abs(v),peak);total+=v*v}
        }
        return {peak,rms:Math.sqrt(total/(buffer.length*buffer.numberOfChannels))};
      };
      const c=new OfflineAudioContext(2,rate*18,rate);
      const s={...Sound,musicVolume:.74,fxVolume:.8};s.setup(c);
      const band=s.band;
      band.open('battle',0);
      const g={level:0,enemies:[],freezeTimer:0,cfg:{maxOn:4},combo:0};
      const levels=[];
      for(let level=0;level<8;level++){
        g.level=level;g.combo=0;
        for(let step=0;step<16;step++)band.playStep(step,(level*16+step)*STEP,g);
      }
      const enemy={signal:0,stun:0};
      g.enemies=[enemy,enemy,{stun:3},{signal:1}];
      for(let n=0;n<2;n++)band.intensity(g);
      levels.push(band.heat);
      g.enemies=[enemy,enemy,enemy];
      for(let n=0;n<2;n++)band.intensity(g);
      levels.push(band.heat);
      g.freezeTimer=2;
      for(let n=0;n<7;n++)band.intensity(g);
      levels.push(band.heat);
      band.intensity(g);levels.push(band.heat);
      band.boss=band.rage=true;g.combo=12;
      for(let n=0;n<32;n++)band.playStep(n,14.4+n*STEP,g);
      const music=await c.startRendering();
      const signatures=new Set();
      for(let i=0;i<8;i++){
        const start=Math.round(i*1.8*rate);
        // Ignore the previous bar's tails and compare the same phrase at the same intensity.
        const a=music.getChannelData(0).subarray(start+rate,start+1.8*rate);
        signatures.add(a.reduce((x,v)=>x+Math.abs(v),0).toFixed(2));
      }
      const fx=new OfflineAudioContext(2,rate,rate);
      const combat={...Sound,fxVolume:.8,lastExpTime:-1};combat.setup(fx);
      combat.shot(3);combat.explosion(true);combat.baseAlert();
      for(let n=1;n<=12;n++)combat.combo(n);
      combat.pulse();combat.steelClang();
      const mix=await fx.startRendering();
      return {levels,arrangements:signatures.size,music:stats(music),effects:stats(mix),step:STEP};
    });
    assert.deepEqual(report.levels,[1,2,2,0]);
    assert.equal(report.arrangements,8);
    assert.equal(report.step,.1125);
    for(const r of [report.music,report.effects]){
      assert.ok(r.rms>.005&&r.peak<1,JSON.stringify(r));
    }
    assert.deepEqual(errors,[]);
    console.log(report);
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
