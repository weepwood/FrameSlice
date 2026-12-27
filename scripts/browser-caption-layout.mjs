import {chromium} from 'playwright-core';
import {mkdir} from 'node:fs/promises';
import {selectOption,themeOption} from './select-option.mjs';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.goto((process.env.APP_URL??'http://127.0.0.1:4173/FrameSlice/')+'?workbench',{waitUntil:'networkidle'});
 await page.getByRole('button',{name:'字幕工作台'}).click();
 const host=page.locator('.caption-react-host');
 await host.locator('[data-save=saved]').waitFor();
 const main=host.locator('.main-column'),side=host.locator('.side-panel');
 const align=async()=>{const a=await main.boundingBox(),b=await side.boundingBox();if(Math.abs(a.y-b.y)>1||Math.abs(a.y+a.height-b.y-b.height)>1)throw Error('editor panels not aligned')};
 await align();
 const dock=host.getByRole('region',{name:'字幕时间轴'});
 const checkDock=async()=>{await dock.evaluate(el=>new Promise((resolve,reject)=>{const root=el.closest('.caption-editor-layout'),main=root.querySelector('.main-column'),side=root.querySelector('.side-panel');const start=performance.now();function check(){const a=main.getBoundingClientRect(),b=side.getBoundingClientRect(),t=el.getBoundingClientRect();if(Math.abs(t.x-a.x)<=2&&Math.abs(t.right-b.right)<=2&&t.y>=a.bottom-1){resolve();return}if(performance.now()-start>3000){reject(Error('timeline layout mismatch '+JSON.stringify({a:a.toJSON(),b:b.toJSON(),t:t.toJSON()})));return}requestAnimationFrame(check)}check()}))};
 await checkDock();
 const frame=host.locator('.video-frame');
 const emptyButtons=frame.getByRole('button',{name:/选择媒体文件|导入 SRT/});
 const checkEmpty=async()=>{
  const root=await host.locator('.caption-editor-layout').boundingBox(),box=await frame.boundingBox();
  if(!root||root.height<609||!box||box.height<210||await emptyButtons.count()!==2)throw Error('empty desktop panel collapsed');
  for(const button of await emptyButtons.all()){
   const b=await button.boundingBox();if(!b||b.y<box.y||b.y+b.height>box.y+box.height+1)throw Error('empty media action clipped');
  }
 };
 await checkEmpty();
 await page.setViewportSize({width:1280,height:720});await checkEmpty();
 await page.setViewportSize({width:1440,height:900});await checkEmpty();
 if(await host.getByRole('toolbar',{name:'字幕校对工具'}).count())throw Error('empty toolbar visible');
 await host.getByRole('button',{name:'语音转录',exact:true}).click();
 await host.getByRole('tab',{name:'转录'}).and(host.locator('[aria-selected=true]')).waitFor();
 const checkTranscription=async()=>{
  const panel=host.locator('.transcribe-panel');
  await panel.waitFor();
  await panel.evaluate(async el=>{
   const tab=el.closest('.caption-tab-content'),bounds=tab.getBoundingClientRect();
   if(tab.scrollWidth>tab.clientWidth+1)throw Error('transcription settings overflow');
   const grid=el.querySelector('.settings-grid'),footer=el.querySelector('.transcribe-bottom');
   if(grid.scrollWidth>grid.clientWidth+1)throw Error('transcription grid overflow');
   const area=grid.getBoundingClientRect();
   if(area.bottom>footer.getBoundingClientRect().top+1)throw Error('settings overlap transcription action');
   for(const item of [footer,...grid.children]){
    if(item!==footer){
     grid.scrollTop+=item.getBoundingClientRect().top-area.top;
     await new Promise(requestAnimationFrame);
     const field=item.getBoundingClientRect();
     if(field.top<area.top-1||field.bottom>area.bottom+1)throw Error('unreachable transcription setting '+item.textContent);
    }
    const box=item.getBoundingClientRect();
    if(!box.height||box.top<bounds.top-1||box.bottom>bounds.bottom+1)
     throw Error('transcription controls clipped '+JSON.stringify({tab:bounds.toJSON(),item:box.toJSON(),width:el.clientWidth,viewport:[innerWidth,innerHeight]}));
   }
   grid.scrollTop=0;
   if(footer.getBoundingClientRect().bottom>bounds.bottom+1)throw Error('transcription action moved');
  });
 };
 await checkTranscription();
 await page.setViewportSize({width:1280,height:720});await checkTranscription();
 await selectOption(page,'计算后端','CPU / WASM',host);
 await page.setViewportSize({width:1440,height:900});
 await host.getByRole('tab',{name:'字幕',exact:true}).click();
 await host.getByRole('button',{name:'加载示例字幕'}).click();
 await host.getByRole('textbox',{name:'第 1 条字幕',exact:true}).waitFor();
 const toolbar=host.getByRole('toolbar',{name:'字幕校对工具'});
 await toolbar.getByRole('button',{name:'更多字幕操作'}).click();
 await host.getByRole('menuitem',{name:'整理文本'}).click();
 await host.locator('.review-notice').waitFor();
 await toolbar.getByRole('button',{name:'更多字幕操作'}).click();
 await host.getByRole('menuitem',{name:'查找并替换'}).click();
 await host.getByRole('textbox',{name:'替换为'}).waitFor();
 await toolbar.getByRole('button',{name:'更多字幕操作'}).click();
 await host.getByRole('menuitem',{name:'关闭替换'}).click();
 await host.getByRole('textbox',{name:'替换为'}).waitFor({state:'detached'});
 const first=host.getByRole('textbox',{name:'第 1 条字幕',exact:true});
 const original=await first.inputValue();
 const textHeight=(await first.boundingBox()).height;
 await first.fill('第一行\n第二行\n第三行\n第四行');
 if((await first.boundingBox()).height<=textHeight)throw Error('multiline text editor did not expand');
 await first.fill(original);
 await host.locator('.cue-row').first().getByRole('button',{name:'跳转到字幕',exact:true}).click();
 await host.locator('.cue-row').first().locator('.cue-current-indicator').waitFor();
 await align();await checkDock();
 const checkFooter=async()=>{const p=await side.boundingBox(),b=await host.getByRole('button',{name:'新增字幕',exact:true}).boundingBox();if(!b||b.y+b.height>p.y+p.height+1)throw Error('caption footer clipped')};
 await checkFooter();
 await page.setViewportSize({width:1280,height:720});await checkDock();await checkFooter();
 await page.setViewportSize({width:1440,height:900});
 await host.getByRole('tab',{name:'样式',exact:true}).click();
 await host.locator('.caption-style-sample').waitFor();
 const bold=host.getByRole('checkbox',{name:'文字加粗'});
 const wasBold=await bold.getAttribute('aria-checked')==='true';
 await bold.click();
 await bold.and(host.locator('[aria-checked="'+String(!wasBold)+'"]')).waitFor();
 if(await host.locator('.caption-style-sample span').evaluate(e=>Number(getComputedStyle(e).fontWeight))!==(wasBold?400:700))throw Error('style sample did not update');
 await bold.click();
 await host.getByRole('tab',{name:'导出',exact:true}).click();await host.getByRole('button',{name:'SRT 通用字幕文件',exact:true}).waitFor();
 await host.getByRole('tab',{name:'转录',exact:true}).click();await host.getByRole('button',{name:/重新生成字幕|开始自动转录/}).waitFor();
 await checkTranscription();
 if(!(await host.getByRole('combobox',{name:'计算后端'}).innerText()).includes('CPU / WASM'))throw Error('backend lost after switching tabs');
 await host.getByRole('tab',{name:'字幕',exact:true}).click();
 await mkdir('visual-regression',{recursive:true});
 await themeOption(page,'light');await page.screenshot({path:'visual-regression/editor-redesign-light.png',animations:'disabled'});
 await themeOption(page,'dark');await host.locator('[data-save=saved]').waitFor();await page.screenshot({path:'visual-regression/editor-redesign-dark.png',animations:'disabled'});
 await page.setViewportSize({width:390,height:844});
 await toolbar.scrollIntoViewIfNeeded();
 if(await toolbar.evaluate(el=>el.scrollWidth>el.clientWidth+1)||await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1))throw Error('mobile editor overflow');
 const labels=await host.locator('.timeline-ruler span').evaluateAll(els=>els.map(el=>({left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right})));
 if(labels.length<2||labels.some((r,i)=>i>0&&r.left<labels[i-1].right+2))throw Error('narrow ruler labels overlap');
 await page.screenshot({path:'visual-regression/editor-redesign-dark-390.png',animations:'disabled'});
 await host.getByRole('tab',{name:'转录',exact:true}).click();
 await checkTranscription();
 await selectOption(page,'计算后端','自动（GPU 优先）',host);
 await checkTranscription();
 console.log(JSON.stringify({multilineEditor:'passed',currentCueIndicator:'passed',fullWidthTimeline:'passed',footerVisible:'passed',transcriptionFit:'passed',auxiliaryPanels:'passed',emptyEntryRouting:'passed',emptyToolsHidden:'passed',alignedPanels:'passed',baseUIMenu:'passed',replace:'passed',mobile:'passed'}));
}finally{await browser.close()}
