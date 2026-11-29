import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, webkit, devices } from 'playwright';

const baseURL = process.env.ARENA_BASE_URL || 'http://127.0.0.1:8000';
const evidence = 'browser-evidence';
await mkdir(evidence, {recursive:true});

async function verify(name, engine, settings, mobile) {
  const browser = await engine.launch({headless:true});
  const context = await browser.newContext({
    ...settings, baseURL, recordVideo: {dir:evidence, size: mobile ? {width:390,height:844} : {width:1280,height:800}}
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const click = async selector => mobile ? page.locator(selector).tap() : page.locator(selector).click();
  const input = page.locator('#typing-input');
  const fit = async () => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ': horizontal page overflow');
  };
  try {
    await page.goto('/code-arena.html');
    await page.locator('#arena-exercise').waitFor();
    await page.waitForFunction(() => document.querySelector('#arena-tier').textContent.includes('Difficulty'));
    await fit();
    for (const lang of ['javascript','c','cpp','python']) {
      await page.selectOption('#arena-language',lang);
      assert.ok((await page.locator('#passage').textContent()).length > 10);
      await fit();
    }
    await click('#theme-btn');
    assert.ok(await page.locator('body').evaluate(el=>el.classList.contains('light-mode')));
    await fit();
    await click('#theme-btn');
    await click('#arena-start');
    const source = await page.locator('#passage').textContent();
    assert.ok(await page.locator('#passage .token-keyword').count() > 0);
    await input.focus();
    // Insert a deliberate typo, then correct using native Backspace.
    await page.keyboard.type(source[0] === 'z' ? 'q' : 'z');
    assert.equal(await page.locator('#mistakes').textContent(),'1');
    await page.keyboard.press('Backspace');
    assert.equal(await input.inputValue(),'');
    assert.equal(await page.locator('#mistakes').textContent(),'0');
    const prevented = await input.evaluate(el => !el.dispatchEvent(new Event('paste',{cancelable:true,bubbles:true})));
    assert.equal(prevented,true);
    // Type real code one character at a time, using the platform's indentation control.
    for(let i=0;i<source.length;) {
      if ((i===0 || source[i-1]==='\n') && source.slice(i,i+4)==='    ') {
        if(mobile) await click('#arena-indent-btn');
        else await page.keyboard.press('Tab');
        i+=4;
        while(source.slice(i,i+4)==='    ') {
          if(mobile) await click('#arena-indent-btn');
          else await page.keyboard.press('Tab');
          i+=4;
        }
      } else {
        if (source[i]==='\n') await page.keyboard.press('Enter');
        else await page.keyboard.insertText(source[i]);
        i++;
      }
      if(i<source.length) assert.equal(await input.inputValue(),source.slice(0,i),name+' typing position '+i);
    }
    await page.waitForFunction(() => document.querySelector('#arena-status').textContent.includes('Completed:'));
    const saved = await page.evaluate(()=>JSON.parse(localStorage.getItem('brokenkey.code-arena.v1')));
    assert.equal(saved.sessions.length,1);
    const record=saved.sessions[0];
    const counts=Object.values(record.counts);
    assert.equal(counts.reduce((n,x)=>n+x.errors,0),1);
    assert.equal(counts.reduce((n,x)=>n+x.attempts,0),source.length+1);
    assert.equal(record.accuracy,Math.round(100*source.length/(source.length+1)));
    await fit();
    await page.screenshot({path:evidence+'/'+name+'-result.png',fullPage:true});
    await page.reload();
    await page.waitForFunction(()=>document.querySelector('#arena-latest').textContent.includes('WPM'));
    await fit();
    await click('#arena-start');
    await click('#arena-cancel');
    assert.equal(await input.isDisabled(),true);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('brokenkey.code-arena.v1')).sessions.length),1);
    assert.deepEqual(errors,[]);
    console.log('PASS '+name+' viewport '+JSON.stringify(page.viewportSize())+': languages, theme, layout, typo/Backspace, indentation, exact completion, analytics, persistence and cancel');
  } finally {
    await context.close();
    await page.video()?.saveAs(evidence+'/'+name+'-code-arena.webm');
    await browser.close();
  }
}
await verify('desktop-chromium',chromium,{viewport:{width:1280,height:800}},false);
await verify('mobile-chrome',chromium,devices['Pixel 7'],true);
await verify('mobile-webkit',webkit,devices['iPhone 13'],true);
