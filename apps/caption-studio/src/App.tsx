import {playerShortcut} from '../../../src/player/shortcuts';
import {loadMediaPlayer} from '../../../src/player/load';
import {readPlaybackPreferences,restorePlayback,savePlayback} from '../../../src/player/preferences';
import {CaptionFullscreen} from './components/CaptionFullscreen';
import {EditorPanels} from './components/EditorPanels';
import {CaptionNumberField} from './components/CaptionNumberField';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,Activity,AlertTriangle,ArrowDownToLine,AudioLines,Check,ChevronDown,Clock3,Download,FileAudio,FileText,FileVideo,FolderOpen,HardDriveDownload,Info,Languages,LoaderCircle,Pause,Play,Plus,RotateCcw,Scissors,Search,Settings2,ShieldCheck,SkipBack,SkipForward,Split,Subtitles,Trash2,Undo2,Redo2,UploadCloud,WandSparkles,X,Keyboard,Repeat2} from 'lucide-react';
import {Tabs} from '@base-ui/react/tabs';
import {CaptionCheckbox} from './components/CaptionCheckbox';
import {CaptionButton} from './components/CaptionButton';
import {ProjectMenu} from './components/ProjectMenu';
import {CaptionProgress} from './components/CaptionProgress';
import {CaptionSelect} from './components/CaptionSelect';
import {Timeline} from './components/Timeline';
import {ReviewTools} from './components/ReviewTools';
import {BatchCueTools} from './components/BatchCueTools';
import {useHistory} from './hooks/useHistory';
import {useTranscriber} from './hooks/useTranscriber';
import {chunksToCues,defaultStyle,fmt,mergeNext,parseSubtitles,parseTime,round3,shiftCues,shortTime,sorted,splitCue,toSRT,toVTT,uid,type CaptionStyle,type Chunk,type Cue,type Issue} from './lib/captions';
import {DraftConflictError,loadProject,saveProject,verifyProject,type Project} from './lib/storage';
import {buildCueIndex} from './lib/cue-index';
import {issueNames,reviewCues} from './lib/review';
import type {Device} from './workers/transcribe.worker';
import {workspace} from '../../../src/core/workspace';
import {version} from '../package.json';

const MODELS=[
  {id:'onnx-community/whisper-tiny',title:'Tiny · 快速',size:'~40 MB'},
  {id:'onnx-community/whisper-base',title:'Base · 均衡',size:'~80 MB'},
  {id:'onnx-community/whisper-small',title:'Small · 较准确',size:'~250 MB'},
  {id:'onnx-community/whisper-tiny.en',title:'Tiny · 仅英语',size:'~40 MB'},
  {id:'onnx-community/whisper-base.en',title:'Base · 仅英语',size:'~80 MB'},
];
const LANGS=[['auto','自动检测'],['chinese','中文'],['english','英语'],['japanese','日语'],['korean','韩语'],['spanish','西班牙语'],['french','法语'],['german','德语'],['russian','俄语'],['hindi','印地语']];
type Tab='cues'|'transcribe'|'style'|'export';
type RenderState={phase:'idle'|'working'|'error';progress:number;message:string};
const download=(data:Blob,name:string)=>{
  const href=URL.createObjectURL(data),a=document.createElement('a');
  a.href=href;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(href),15000);
};
const sizeText=(b:number)=>b>1024*1024?`${(b/1024/1024).toFixed(1)} MB`:`${(b/1024).toFixed(0)} KB`;
const baseName=(n:string)=>n.replace(/\.[^.]+$/,'')||'captions';
const sampleCues: Cue[]=[
  {id:uid(),start:0.4,end:3.1,text:'欢迎使用 Caption Studio。'},
  {id:uid(),start:3.3,end:6.7,text:'所有视频和字幕编辑都在你的浏览器中进行。'},
  {id:uid(),start:7,end:10.8,text:'导入本地视频，即可体验 AI 转录与精确校对。'},
];
function iconStatus(text:string){return <span className="pill-status"><ShieldCheck size={13}/>{text}</span>}

export default function App({embedded=false}:{embedded?:boolean}={}){
  const [file,setFile]=useState<File|null>(null);
  const [projectName,setProjectName]=useState('未命名项目');
  const [originalMediaName,setOriginalMediaName]=useState('');
  const [duration,setDuration]=useState(0);
  const [time,setTime]=useState(0);
  const [playing,setPlaying]=useState(false);
  const [peaks,setPeaks]=useState<number[]>([]);
  const [model,setModel]=useState(MODELS[1].id);
  const [language,setLanguage]=useState('auto');
  const [device,setDevice]=useState<Device>('auto');
  const [maxChars,setMaxChars]=useState(30);
  const [style,setStyle]=useState<CaptionStyle>(defaultStyle);
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [batchMode,setBatchMode]=useState(false);
  const [batchIds,setBatchIds]=useState<Set<string>>(()=>new Set());
  const [tab,setTab]=useState<Tab>('cues');
  const [query,setQuery]=useState('');
  const [onlyIssues,setOnlyIssues]=useState(false);
  const [issueKind,setIssueKind]=useState<Issue|'all'>('all');
  const [cuePage,setCuePage]=useState(0);
  const [pageDraft,setPageDraft]=useState<string|null>(null);
  const [followPlayback,setFollowPlayback]=useState(true);
  const [playbackRate,setPlaybackRate]=useState(()=>readPlaybackPreferences().rate);
  const [loopSelected,setLoopSelected]=useState(false);
  const [shortcutsOpen,setShortcutsOpen]=useState(false);
  const [dragging,setDragging]=useState(false);
  const dragDepth=useRef(0);
  const [error,setError]=useState('');
  const [saved,setSaved]=useState<'loading'|'saved'|'saving'|'error'|'conflict'>('loading');
  const revision=useRef<string|null>(null);
  const committed=useRef<string|null>(null);
  const saveQueue=useRef<Promise<void>>(Promise.resolve());
  const conflict=useRef(false);
  const [hydrated,setHydrated]=useState(false);
  const [loadFailed,setLoadFailed]=useState(false);
  const [loadAttempt,setLoadAttempt]=useState(0);
  const [saveAttempt,setSaveAttempt]=useState(0);
  const [renderState,setRenderState]=useState<RenderState>({phase:'idle',progress:0,message:''});
  const [font,setFont]=useState<File|null>(null);
  const [shift,setShift]=useState('0.5');
  const shell=useRef<HTMLDivElement>(null);
  const video=useRef<HTMLVideoElement>(null);
  const mediaInput=useRef<HTMLInputElement>(null);
  const captionsInput=useRef<HTMLInputElement>(null);
  const projectInput=useRef<HTMLInputElement>(null);
  const fontInput=useRef<HTMLInputElement>(null);
  const searchInput=useRef<HTMLInputElement>(null);
  const cueListRef=useRef<HTMLDivElement>(null);
  const renderAbort=useRef<AbortController|null>(null);
  useEffect(()=>()=>renderAbort.current?.abort(),[]);
  const {value:cues,set:setCues,reset:resetCues,undo,redo,canUndo,canRedo}=useHistory<Cue[]>([]);
  const [mediaURL,setMediaURL]=useState<string|null>(null);
  const [playerReady,setPlayerReady]=useState(false);
  const [playerFailed,setPlayerFailed]=useState(false);
  useEffect(()=>{
    if(!mediaURL)return;
    let active=true;setPlayerFailed(false);
    loadMediaPlayer().then(()=>{if(active)setPlayerReady(true)},()=>{if(active)setPlayerFailed(true)});
    return()=>{active=false};
  },[mediaURL]);

  useEffect(()=>{
    if(!file){setMediaURL(null);return}
    const url=URL.createObjectURL(file);setMediaURL(url);
    return()=>URL.revokeObjectURL(url);
  },[file]);
  const isVideo=Boolean(file?.type.startsWith('video/')||file?.name.match(/\.(mp4|mov|webm|m4v)$/i));
  const cueDuration=useMemo(()=>cues.reduce((max,cue)=>Math.max(max,cue.end),0),[cues]);
  const effectiveDuration=Math.max(cueDuration,duration);
  const intervals=useMemo(()=>buildCueIndex(cues),[cues]);
  const activeCue=intervals.active(time);
  const selectedCue=useMemo(()=>cues.find(c=>c.id===selectedId)??null,[cues,selectedId]);
  const review=useMemo(()=>reviewCues(cues),[cues]);
  const problemCount=review.total;
  const shown=useMemo(()=>{const term=query.trim().toLocaleLowerCase();return cues.filter(c=>(!onlyIssues||(issueKind==='all'?review.byId.has(c.id):review.byId.get(c.id)?.includes(issueKind)))&&c.text.toLocaleLowerCase().includes(term))},[cues,query,onlyIssues,issueKind,review]);
  const cueIndex=useMemo(()=>new Map(cues.map((cue,i)=>[cue.id,i])),[cues]);
  useEffect(()=>{setBatchIds(old=>{const next=new Set([...old].filter(id=>cueIndex.has(id)));return next.size===old.size?old:next})},[cueIndex]);
  const closeBatch=()=>{setBatchMode(false);setBatchIds(new Set())};

  const pageCount=Math.max(1,Math.ceil(shown.length/100));
  const currentPage=Math.min(cuePage,pageCount-1);
  const pageCues=useMemo(()=>shown.slice(currentPage*100,(currentPage+1)*100),[shown,currentPage]);
  const changeQuery=(value:string)=>{setQuery(value);setCuePage(0)};
  const changeIssueFilter=(value:boolean)=>{setOnlyIssues(value);setIssueKind('all');setCuePage(0)};
  const browsePage=(page:number)=>{setFollowPlayback(false);setCuePage(Math.max(0,Math.min(pageCount-1,page)));setPageDraft(null)};
  const commitPage=()=>{if(pageDraft!==null){const value=Number(pageDraft);if(pageDraft.trim()&&Number.isInteger(value))browsePage(value-1);else setPageDraft(null)}};
  useEffect(()=>setPageDraft(null),[query,onlyIssues,issueKind,pageCount]);
  useEffect(()=>{
    if(batchMode||!followPlayback||tab!=='cues'||query||onlyIssues||!activeCue)return;
    const root=cueListRef.current?.getRootNode();
    const focused=root instanceof ShadowRoot?root.activeElement:document.activeElement;
    if(cueListRef.current?.contains(focused))return;
    const index=cueIndex.get(activeCue.id);
    if(index!==undefined){
      const nextPage=Math.floor(index/100);
      if(nextPage!==currentPage){setCuePage(nextPage);return;}
    }
    const active=cueListRef.current?.querySelector('[data-current="true"]');
    if(active)active.scrollIntoView({block:'nearest',behavior:'smooth'});
  },[activeCue?.id,followPlayback,tab,query,onlyIssues,cueIndex,currentPage,batchMode]);
  useEffect(()=>{if(video.current)video.current.playbackRate=playbackRate},[playbackRate,mediaURL]);
  const onChunks=useCallback((chunks:Chunk[])=>{
    setCues(previous=>sorted([...previous,...chunksToCues(chunks,maxChars,duration||undefined)]));
    setSelectedId(null);
  },[duration,maxChars,setCues]);
  const transcriber=useTranscriber(onChunks,setPeaks);
  const busy=['loading','extracting','running'].includes(transcriber.state.phase);

  useEffect(()=>{
    let cancelled=false;
    loadProject().then(({project:p,revision:loadedRevision})=>{
      if(cancelled)return;
      const clean=p?verifyProject(p):{version:1 as const,name:'未命名项目',mediaName:'',duration:0,cues:[],style:defaultStyle,updatedAt:0};
      revision.current=loadedRevision;conflict.current=false;
      committed.current=JSON.stringify([clean.name,clean.mediaName,clean.cues.reduce((max,c)=>Math.max(max,c.end),clean.duration),clean.cues,clean.style]);
      setProjectName(clean.name);setOriginalMediaName(clean.mediaName);
      setDuration(clean.duration);setStyle(clean.style);resetCues(clean.cues);closeBatch();
      setFile(null);setTime(0);setPeaks([]);setSelectedId(null);setQuery('');setOnlyIssues(false);setIssueKind('all');setCuePage(0);
    }).then(()=>{if(!cancelled){setSaved('saved');setLoadFailed(false);setHydrated(true)}}).catch(()=>{if(!cancelled){setSaved('error');setLoadFailed(true)}});
    return()=>{cancelled=true};
  },[resetCues,loadAttempt]);
  useEffect(()=>{
    if(!hydrated||conflict.current)return;
    const p:Project={version:1,name:projectName,mediaName:file?.name||originalMediaName,duration:effectiveDuration,cues,style,updatedAt:Date.now()};
    const signature=JSON.stringify([p.name,p.mediaName,p.duration,p.cues,p.style]);
    let cancelled=false;
    setSaved('saving');
    const timer=setTimeout(()=>{
      saveQueue.current=saveQueue.current.then(async()=>{
        if(cancelled||conflict.current)return;
        if(signature===committed.current){setSaved('saved');return}
        try{
          revision.current=await saveProject(p,revision.current);
          committed.current=signature;
          if(!cancelled)setSaved('saved');
        }catch(e){
          if(e instanceof DraftConflictError){conflict.current=true;setSaved('conflict')}
          else if(!cancelled)setSaved('error');
        }
      });
    },600);
    return()=>{cancelled=true;clearTimeout(timer)};
  },[hydrated,projectName,file,originalMediaName,effectiveDuration,cues,style,saveAttempt]);

  const loadMedia=(f:File)=>{
    if(!hydrated)return;
    if(!f.type.startsWith('video/')&&!f.type.startsWith('audio/')&&!/\.(mp4|mov|webm|m4v|mp3|m4a|wav|ogg|flac|aac)$/i.test(f.name)){
      setError('请选择音频或视频文件');return;
    }
    const relink=Boolean(cues.length&&(!file&&!originalMediaName||originalMediaName===f.name));
    if(cues.length&&!relink&&!window.confirm('打开新媒体将清空当前字幕。请先导出工程或字幕。确定继续？'))return;
    renderAbort.current?.abort();transcriber.stop();setError('');setFile(f);
    if(!relink){closeBatch();setProjectName(baseName(f.name));setDuration(0);setSelectedId(null);resetCues([])}
    setOriginalMediaName(f.name);setTime(0);setPeaks([]);
    setRenderState({phase:'idle',progress:0,message:''});
  };
  const openMediaOrSubtitle=(f:File)=>{
    if(/\.(srt|vtt)$/i.test(f.name)){void importSubtitles(f);return;}
    if(/\.json$/i.test(f.name)){void importProject(f);return;}
    loadMedia(f);
  };
  const importSubtitles=async(f:File)=>{
    if(!hydrated)return;
    setError('');
    try{
      const buffer=await f.arrayBuffer();
      let text=new TextDecoder('utf-8').decode(buffer);
      if((text.match(/�/g)||[]).length>2)text=new TextDecoder('gb18030').decode(buffer);
      const parsed=parseSubtitles(text);
      if(!parsed.length)throw Error('未检测到有效的字幕时间轴');
      if(cues.length&&!window.confirm('导入字幕将替换当前字幕，是否继续？（可撤销）'))return;
      transcriber.stop();closeBatch();setCues(parsed);setSelectedId(parsed[0].id);setTab('cues');setQuery('');setOnlyIssues(false);setIssueKind('all');setCuePage(0);
      if(!file)setProjectName(baseName(f.name));
    }catch(e){setError(`字幕导入失败：${String(e instanceof Error?e.message:e)}`)}
  };
  const importProject=async(f:File)=>{
    if(!hydrated)return;
    try{
      const p=verifyProject(JSON.parse(await f.text()));
      if((cues.length||file||originalMediaName)&&!window.confirm('打开工程将替换当前工程。请先导出备份。确定继续？'))return;
      renderAbort.current?.abort();transcriber.stop();setFile(null);setPeaks([]);setTime(0);
      setDuration(p.duration);setProjectName(p.name);setOriginalMediaName(p.mediaName);
      setStyle(p.style);resetCues(p.cues);closeBatch();setSelectedId(null);setError('');setTab('cues');setQuery('');setOnlyIssues(false);setIssueKind('all');setCuePage(0);
    }catch(e){setError(`项目导入失败：${String(e instanceof Error?e.message:e)}`)}
  };
  const reset=async()=>{
    if(!hydrated)return;
    renderAbort.current?.abort();
    transcriber.stop();closeBatch();resetCues([]);setFile(null);setPeaks([]);setProjectName('未命名项目');
    setOriginalMediaName('');setDuration(0);setTime(0);setSelectedId(null);setStyle(defaultStyle);setError('');
    // Save the empty project through the same atomic revision check; never delete another tab's draft.
  };
  const seek=(s:number)=>{
    const t=Math.max(0,Math.min(s,effectiveDuration));
    if(video.current)video.current.currentTime=t;
    setTime(t);
  };
  const play=()=>{if(!video.current)return;if(video.current.paused)void video.current.play();else video.current.pause()};
  const startTranscription=()=>{
    if(!file)return;
    if(cues.length&&!window.confirm('重新转录将替换当前所有字幕。是否继续？'))return;
    setError('');setPeaks([]);closeBatch();resetCues([]);setSelectedId(null);setTab('transcribe');
    // Automatically extract the original File audio in a Worker, no 350 MB cap.
    transcriber.transcribe(file,model,language==='auto'?null:language,device);
  };
  const makeWaveform=()=>{
    if(!file)return;
    setError('');setPeaks([]);setTab('transcribe');transcriber.extractWaveform(file);
  };
  const cancelTask=()=>{transcriber.stop()};
  const updateCue=(id:string,patch:Partial<Cue>)=>setCues(list=>{
    const next=list.map(c=>c.id===id?{...c,...patch}:c);
    return 'start' in patch?sorted(next):next;
  },'text' in patch?`text:${id}`:'');
  const insertAfter=(id?:string)=>{
    const index=id?cues.findIndex(c=>c.id===id):cues.length-1;
    const start=index>=0?(cues[index]?.end||0):0;
    const next=cues[index+1]?.start;
    const end=next&&next>start+0.1?Math.min(next,start+2):start+2;
    const cue:Cue={id:uid(),start:round3(start),end:round3(end),text:''};
    setCues(list=>[...list.slice(0,index+1),cue,...list.slice(index+1)]);setSelectedId(cue.id);setQuery('');setOnlyIssues(false);setIssueKind('all');setCuePage(Math.floor((index+1)/100));
  };
  const jumpToCue=(id:string)=>{
    const cue=cues.find(c=>c.id===id);
    if(!cue)return;
    setTab('cues');setOnlyIssues(false);setIssueKind('all');setQuery('');setCuePage(Math.floor((cueIndex.get(id)??0)/100));setSelectedId(id);seek(cue.start);
    window.requestAnimationFrame(()=>cueListRef.current?.querySelector(`[data-cue-id="${CSS.escape(id)}"]`)?.scrollIntoView({block:'center',behavior:'smooth'}));
  };
  const reviewNavigate=(id:string)=>{
    const index=shown.findIndex(c=>c.id===id);
    if(index<0){jumpToCue(id);return}
    setSelectedId(id);setCuePage(Math.floor(index/100));seek(shown[index].start);
    window.requestAnimationFrame(()=>cueListRef.current?.querySelector(`[data-cue-id="${CSS.escape(id)}"]`)?.scrollIntoView({block:'center',behavior:'smooth'}));
  };
  const exportQuality=()=>{
    const findings=cues.flatMap((c,index)=>{const issues=review.byId.get(c.id);return issues?[{index:index+1,id:c.id,start:c.start,end:c.end,issues}]:[]});
    download(new Blob([JSON.stringify({schema:1,project:projectName,totalCues:cues.length,affectedCues:review.affected,totalFindings:review.total,counts:review.counts,findings},null,2)],{type:'application/json'}),baseName(projectName)+'-quality.json');
  };
  const exportAs=(kind:'srt'|'vtt'|'json')=>{
    const valid=cues.filter(c=>c.end>c.start&&c.text.trim());
    if(!valid.length){setError('没有可导出的有效字幕');return;}
    const p:Project={version:1,name:projectName,mediaName:file?.name||originalMediaName,duration:effectiveDuration,cues,style,updatedAt:Date.now()};
    const data=kind==='srt'?toSRT(valid):kind==='vtt'?toVTT(valid):JSON.stringify(p,null,2);
    download(new Blob([data],{type:kind==='json'?'application/json':'text/plain;charset=utf-8'}),`${baseName(projectName)}.${kind}`);
  };
  const renderVideo=async()=>{
    if(!file||!isVideo||!cues.length||renderAbort.current)return;
    setError('');setRenderState({phase:'working',progress:0,message:'正在下载 FFmpeg 并准备文件…'});
    const controller=new AbortController();renderAbort.current=controller;
    try{
      const {burnVideo}=await import('./lib/burn');
      const width=video.current?.videoWidth??0,height=video.current?.videoHeight??0;
      const out=await workspace.run('burn',file,controller.signal,ctx=>burnVideo({file,duration,width,height,cues,style,font:font??undefined,signal:controller.signal,onProgress:p=>{setRenderState({phase:'working',progress:p,message:'正在编码视频…'});ctx.progress(p,'正在编码视频')}}));
      download(out,`${baseName(projectName)}-captioned.mp4`);
      setRenderState({phase:'idle',progress:0,message:'视频已导出'});
    }catch(e){setRenderState({phase:'error',progress:0,message:controller.signal.aborted?'已取消渲染':String(e instanceof Error?e.message:e)})}
    finally{renderAbort.current=null}
  };
  const exportProject=()=>{
    const p:Project={version:1,name:projectName,mediaName:file?.name||originalMediaName,duration:effectiveDuration,cues,style,updatedAt:Date.now()};
    download(new Blob([JSON.stringify(p,null,2)],{type:'application/json'}),`${baseName(projectName)}.caption-project.json`);
  };
  useEffect(()=>{
    const handle=(e:KeyboardEvent)=>{
      const path=e.composedPath();
      if(!hydrated||e.defaultPrevented||e.isComposing||!shell.current||!path.includes(shell.current))return;
      const interactive=path.some(node=>node instanceof Element&&node.matches('textarea,input,select,button,a,[contenteditable],[role=button],[role=checkbox],[role=slider],[role=combobox],[role=tab],[role=menuitem],[role=option]'));
      // Undo/redo also works while a button or tab has focus; only text entry keeps the browser's own undo.
      const typing=path.some(node=>node instanceof Element&&node.matches('textarea,input,select,[contenteditable],[role=textbox],[role=combobox]'));
      if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){
        e.preventDefault();setTab('cues');setOnlyIssues(false);setIssueKind('all');
        window.requestAnimationFrame(()=>searchInput.current?.focus());return;
      }
      if(e.key==='Escape'&&shortcutsOpen){setShortcutsOpen(false);return;}
      if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){
        if(typing||shortcutsOpen)return;
        e.preventDefault();if(e.shiftKey)redo();else undo();return;
      }else if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='y'){
        if(typing||shortcutsOpen)return;
        e.preventDefault();redo();return;
      }
      if(interactive||shortcutsOpen)return;
      if(e.key==='?'){e.preventDefault();setShortcutsOpen(true);return;}
      else if(e.code==='Space'||e.key.toLowerCase()==='k'){e.preventDefault();play()}
      else if(e.key.toLowerCase()==='j'){e.preventDefault();seek(time-5)}
      else if(e.key.toLowerCase()==='l'){e.preventDefault();seek(time+5)}
    };
    window.addEventListener('keydown',handle);return()=>window.removeEventListener('keydown',handle);
  });
  const mediaMissing=Boolean(originalMediaName&&!file);

  return <div ref={shell} tabIndex={-1} className={`app-shell ${embedded?'embedded':''} ${dragging?'dragging':''}`}
    onDragEnter={e=>{if(Array.from(e.dataTransfer.types).includes('Files')){dragDepth.current++;setDragging(true)}}}
    onDragOver={e=>{if(Array.from(e.dataTransfer.types).includes('Files')){e.preventDefault();e.dataTransfer.dropEffect='copy'}}}
    onDragLeave={e=>{if(Array.from(e.dataTransfer.types).includes('Files')){dragDepth.current=Math.max(0,dragDepth.current-1);if(!dragDepth.current)setDragging(false)}}}
    onDrop={e=>{e.preventDefault();dragDepth.current=0;setDragging(false);if(e.dataTransfer.files[0])openMediaOrSubtitle(e.dataTransfer.files[0])}}>
    {dragging&&<div className="file-drop-overlay" role="status"><div><UploadCloud size={30}/><strong>松开以导入文件</strong><span>支持音视频、SRT、VTT 与字幕工程</span></div></div>}
    {!embedded&&<header className="topbar" inert={!hydrated}>
      <div className="brand"><span className="brand-mark"><AudioLines size={20} strokeWidth={2.5}/></span><div><b>caption<span className="brand-light">studio</span></b><small>LOCAL FIRST EDITOR</small></div></div>
      <span className="header-divider"/>
      <div className="project-name"><input aria-label="项目名称" value={projectName} onChange={e=>setProjectName(e.target.value)} maxLength={100}/><ChevronDown size={14}/></div>
      <div className="header-spacer"/>
      <div className="save-indicator">{saved==='saved'?<Check size={14}/>:saved==='saving'?<LoaderCircle className="spin" size={14}/>:<AlertTriangle size={14}/>} <span>{saved==='saved'?'已保存到本地':saved==='saving'?'正在保存':saved==='loading'?'正在读取':saved==='conflict'?'草稿冲突':'保存失败'}</span></div>
      <button className="btn small icon-help" onClick={()=>setShortcutsOpen(true)} title="查看键盘快捷键" aria-label="键盘快捷键"><Keyboard size={17}/></button>
      <button className="btn small outline" onClick={exportProject}><HardDriveDownload size={16}/>导出工程</button>
      <button className="btn small primary" onClick={()=>mediaInput.current?.click()}><FolderOpen size={16}/>打开媒体</button>
    </header>}
    <input ref={mediaInput} type="file" accept="video/*,audio/*,.mp4,.m4a,.webm,.wav,.mov" hidden onChange={e=>{if(e.target.files?.[0])loadMedia(e.target.files[0]);e.target.value=''}}/>
    <input ref={captionsInput} type="file" accept=".srt,.vtt" hidden onChange={e=>{if(e.target.files?.[0])void importSubtitles(e.target.files[0]);e.target.value=''}}/>
    <input ref={projectInput} type="file" accept=".json" hidden onChange={e=>{if(e.target.files?.[0])void importProject(e.target.files[0]);e.target.value=''}}/>
    <input ref={fontInput} type="file" accept=".ttf,.otf" hidden onChange={e=>{setFont(e.target.files?.[0]??null);e.target.value=''}}/>

    {loadFailed&&<div className="error-banner" role="alert"><AlertTriangle size={16}/><span>无法读取本地字幕草稿，已暂停自动保存以保护旧数据。</span><CaptionButton onClick={()=>{setLoadFailed(false);setSaved('loading');setLoadAttempt(n=>n+1)}}>重试读取</CaptionButton></div>}
    {hydrated&&saved==='conflict'&&<div className="error-banner draft-conflict" role="alert"><AlertTriangle size={16}/><span>另一标签页已更新草稿。当前编辑仍保留，自动保存已暂停；可导出备份后重新读取。</span><CaptionButton onClick={exportProject}>导出当前备份</CaptionButton><CaptionButton onClick={()=>{if(window.confirm('重新读取将替换本页未保存的编辑。请先导出备份。确定继续？')){transcriber.stop();renderAbort.current?.abort();setHydrated(false);setSaved('loading');setLoadAttempt(n=>n+1)}}}>读取最新草稿</CaptionButton></div>}
    {hydrated&&saved==='error'&&<div className="error-banner" role="alert"><AlertTriangle size={16}/><span>字幕草稿未能保存，请重试或导出工程备份。</span><CaptionButton onClick={()=>setSaveAttempt(n=>n+1)}>重试保存</CaptionButton><CaptionButton onClick={exportProject}>导出备份</CaptionButton></div>}
    <div className="workspace" inert={!hydrated}>
      {!embedded&&<aside className="nav-rail" aria-label="工作区">
        <span className="rail-label">FRAMESLICE / WORKSPACE</span>
        <a href="/FrameSlice/" className="rail-item frame-home-link"><ArrowLeft size={18}/>返回视频工具</a>
        <button className="rail-item selected"><Subtitles size={18}/>字幕工作台</button>
        <div className="rail-spacer"/>
        <div className="rail-info"><ShieldCheck size={17}/><div><b>纯本地处理</b><small>媒体不会上传到服务端。模型与运行资源需首次联网下载。</small></div></div>
        <button className="rail-item reset" onClick={()=>{if(window.confirm('确定新建空白工程？未导出的媒体不会保存。'))void reset()}}><RotateCcw size={17}/>新建工程</button>
        <div className="rail-version">FRAMESLICE / CAPTION STUDIO · {version}</div>
      </aside>}
      <main className="editor-area">
        {embedded&&<div className="caption-action-toolbar" role="toolbar" aria-label="字幕工作台操作">
          <div className="caption-project-group">
            <div className="caption-project-field"><FileText size={16} aria-hidden="true"/><input aria-label="字幕工程名称" placeholder="工程名称" value={projectName} onChange={e=>setProjectName(e.target.value)} maxLength={100}/></div>
            <span className="caption-save-state" data-save={saved} role="status">{saved==='saved'?'已保存':saved==='saving'?'保存中…':saved==='loading'?'读取中…':saved==='conflict'?'草稿冲突':'保存异常'}</span>
          </div>
          <div className="caption-toolbar-actions">
            {(busy||transcriber.state.phase==='error'||transcriber.state.phase==='done')&&tab!=='transcribe'&&<button className="btn outline caption-task-status" onClick={()=>setTab('transcribe')}>{busy?'转录 / 波形 '+Math.round(transcriber.state.progress)+'%':transcriber.state.phase==='error'?'处理失败 · 查看':'处理完成 · 查看'}</button>}
            <CaptionButton onClick={()=>captionsInput.current?.click()}><FileText size={15}/>导入字幕</CaptionButton>
            <ProjectMenu onOpen={()=>projectInput.current?.click()} onExport={exportProject} onNew={()=>{if(window.confirm('确定新建空白工程？未导出的内容可能丢失。'))void reset()}} canPackage={!!file&&!!cues.length&&!busy} onPackage={()=>{if(!file||!cues.length||busy)return;window.dispatchEvent(new CustomEvent('frameslice:subtitle-package',{detail:{file,subtitle:new File([toSRT(cues)],'caption-export.srt',{type:'text/plain;charset=utf-8'})}}))}}/>
            <CaptionButton primary onClick={()=>mediaInput.current?.click()}><FileVideo size={15}/>打开媒体</CaptionButton>
          </div>
        </div>}
        {!embedded&&<div className="editor-header">
          <div><div className="eyebrow">EDITOR / LOCAL WORKSPACE</div><h1>字幕编辑工作台</h1><p>导入媒体 · 本地识别 · 精确校对 · 导出成片</p></div>
          <div className="editor-header-actions">{iconStatus('无需上传视频')}<span className="line-separator"/><span className="header-meta">{cues.length} 条字幕</span></div>
        </div>
        }
        {error&&<div className="error-banner" role="alert"><AlertTriangle size={16}/><span>{error}</span><button aria-label="关闭错误提示" onClick={()=>setError('')}><X size={16}/></button></div>}
        {mediaMissing&&<div className="notice-banner"><Info size={16}/>已恢复字幕工程，但媒体文件不会自动保存。请重新打开「{originalMediaName}」以继续视频预览。</div>}
        <EditorPanels viewer={
            <section className="video-panel surface">
              <div className="section-title"><div className="caption-viewer-heading"><FileVideo size={15}/><strong>媒体预览</strong>{file&&<span className="caption-media-name" title={file.name}>{file.name}</span>}</div><span className="caption-viewer-state"><span className={file?'caption-media-dot ready':'caption-media-dot'}/>{file?(isVideo?'视频':'音频'):'未导入媒体'}</span></div>
              <div className="video-frame" data-media-loaded={!!mediaURL}>
                {mediaURL?<media-controller className="fs-media-player" noautohide="" gesturesdisabled="" nohotkeys="" tabIndex={0} aria-label="字幕媒体播放控制" onKeyDown={e=>playerShortcut(e.nativeEvent,e.currentTarget)}>
                  <video ref={video} src={mediaURL} slot="media" playsInline preload="metadata" controls={!playerReady} onTimeUpdate={e=>{
                     const v=e.currentTarget;
                     if(loopSelected&&selectedCue&&selectedCue.end>selectedCue.start&&!v.paused&&(v.currentTime>=selectedCue.end||v.currentTime<selectedCue.start)){
                       v.currentTime=selectedCue.start;
                     }
                     setTime(v.currentTime);
                   }} onLoadedMetadata={e=>{if(Number.isFinite(e.currentTarget.duration))setDuration(e.currentTarget.duration);restorePlayback(e.currentTarget);setPlaybackRate(e.currentTarget.playbackRate)}} onVolumeChange={e=>savePlayback(e.currentTarget)} onRateChange={e=>{setPlaybackRate(e.currentTarget.playbackRate);savePlayback(e.currentTarget)}} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={()=>setPlaying(false)} onClick={play}/>
                  {activeCue&&<div slot="middle-chrome" className={`caption-overlay ${style.position}`}><span style={{color:style.textColor,backgroundColor:colorAlpha(style.boxColor,style.boxOpacity),fontSize:`clamp(14px,${(style.fontSize/1080*100).toFixed(2)}cqh,${style.fontSize}px)`,fontWeight:style.bold?700:400}}>{activeCue.text}</span></div>}
                  {!isVideo&&<div slot="centered-chrome" className="audio-backdrop"><Activity size={50} strokeWidth={1.1}/><p>音频预览</p></div>}
                  {playerReady&&<><media-loading-indicator slot="centered-chrome"/>
                  <div className="fs-player-controls">
                    <media-time-range/>
                    <media-control-bar>
                      <media-seek-backward-button seekoffset="5"/><media-play-button/><media-seek-forward-button seekoffset="5"/><media-time-display showduration=""/>
                      <button className="fs-player-loop" disabled={!selectedCue||!file} aria-pressed={loopSelected} title="循环播放已选字幕" aria-label="循环播放选中字幕" onClick={()=>{if(!loopSelected&&selectedCue)seek(selectedCue.start);setLoopSelected(v=>!v)}}><Repeat2 size={17}/></button>
                      <span className="fs-player-spacer"/><media-mute-button/><media-volume-range/><media-playback-rate-menu-button/>{isVideo&&<media-pip-button/>}<CaptionFullscreen video={video} onError={setError}/>
                    </media-control-bar>
                  </div><media-playback-rate-menu anchor="auto" hidden rates="0.25 0.5 0.75 1 1.25 1.5 2"/></>}
                </media-controller>:<div className="empty-media"><div className="empty-icon"><UploadCloud size={26}/></div><h2>开始编辑字幕</h2><p>拖入音视频文件，或导入已有字幕</p><div className="empty-actions"><CaptionButton primary onClick={()=>mediaInput.current?.click()}><FileVideo size={16}/>选择媒体文件</CaptionButton><CaptionButton onClick={()=>captionsInput.current?.click()}><FileText size={16}/>导入 SRT / VTT</CaptionButton></div>{!cues.length&&<button className="text-button" onClick={()=>{resetCues(sampleCues.map(c=>({...c,id:uid()})));setSelectedId(null);setProjectName('示例字幕')}}>加载示例字幕</button>}<span className="caption-media-formats">MP4 · WebM · MP3 · WAV</span></div>}
              </div>
              {playerFailed&&mediaURL&&<div role="status" className="media-info">专业播放器加载失败，已使用浏览器原生控件。</div>}
              {!mediaURL&&<div className="playback-controls" data-virtual-empty={!cues.length}>
                <button className="play-button" onClick={play} disabled={!file} aria-label={playing?'暂停':'播放'}>{playing?<Pause size={17} fill="currentColor"/>:<Play size={17} fill="currentColor"/>}</button>
                <button className="icon-btn" aria-label="后退 5 秒" title="后退 5 秒" onClick={()=>seek(time-5)}><SkipBack size={17}/></button>
                <button className="icon-btn" aria-label="前进 5 秒" title="前进 5 秒" onClick={()=>seek(time+5)}><SkipForward size={17}/></button>
                <span className="playback-time">{shortTime(time)} <span>/ {shortTime(effectiveDuration)}</span></span>
                <input type="range" min={0} max={effectiveDuration||1} step={.01} value={Math.min(time,effectiveDuration)} aria-label="跳转播放位置" onChange={e=>seek(Number(e.target.value))}/>
                <button className={`icon-btn loop-button ${loopSelected?'active':''}`} disabled={!selectedCue||!file} aria-pressed={loopSelected} title="循环播放已选字幕" aria-label="循环播放选中字幕" onClick={()=>{if(!loopSelected&&selectedCue)seek(selectedCue.start);setLoopSelected(v=>!v)}}><Repeat2 size={17}/></button>
                <label className="speed-control"><span>倍速</span><CaptionSelect label="播放速度" value={playbackRate} onChange={setPlaybackRate} options={[.5,.75,1,1.25,1.5,2].map(value=>({value,label:value+"×"}))}/></label>
              </div>}
              {file&&<div className="media-info"><div><FileAudio size={14}/><span>{isVideo?'视频文件':'音频文件'}</span></div><span>{sizeText(file.size)}</span></div>}
            </section>} timeline={<Timeline intervalIndex={intervals} duration={effectiveDuration} cues={cues} peaks={peaks} time={time} selectedId={selectedId} onSeek={seek} onSelect={id=>{setSelectedId(id);const index=cueIndex.get(id);if(index!==undefined){setQuery('');setOnlyIssues(false);setIssueKind('all');setCuePage(Math.floor(index/100));setTab('cues')}}} onUpdate={updateCue} onWaveform={()=>void makeWaveform()} waveformDisabled={!file||busy}/>} inspector={<aside className="side-panel surface">
            <div className="caption-inspector-heading"><div><Subtitles size={16}/><strong>字幕编辑</strong></div><span>{cues.length} 条字幕</span></div>
            <Tabs.Root value={tab} onValueChange={value=>setTab(value as Tab)} className="caption-inspector-tabs">
            <Tabs.List className="side-tabs" aria-label="工作区功能">
              <Tabs.Tab value="cues" className={tab==='cues'?'active':''}><Subtitles size={16}/>字幕</Tabs.Tab>
              <Tabs.Tab value="transcribe" className={tab==='transcribe'?'active':''}><AudioLines size={16}/>转录{busy&&<span className="caption-running-dot"/>}</Tabs.Tab>
              <Tabs.Tab value="style" className={tab==='style'?'active':''}><Settings2 size={16}/>样式</Tabs.Tab>
              <Tabs.Tab value="export" className={tab==='export'?'active':''}><ArrowDownToLine size={16}/>导出</Tabs.Tab>
            </Tabs.List>
            <Tabs.Panel value="transcribe" className="caption-tab-content">
            <section className="transcribe-panel surface">
              <div className="caption-tool-heading"><div><strong>语音转录</strong><p>使用本地模型识别音轨并生成字幕。</p></div><span className="caption-local-label"><Activity size={13}/> 本地模型</span></div>
              <div className="settings-grid">
                <div className="caption-field"><span>识别模型</span><CaptionSelect label="识别模型" value={model} disabled={busy} onChange={setModel} options={MODELS.map(m=>({value:m.id,label:m.title+" ("+m.size+")"}))}/></div>
                <div className="caption-field"><span>原文语言</span><CaptionSelect label="原文语言" value={language} disabled={busy||model.endsWith('.en')} onChange={setLanguage} options={LANGS.map(([value,label])=>({value,label}))}/></div>
                <div className="caption-field"><span>计算后端</span><CaptionSelect<Device> label="计算后端" value={device} disabled={busy} onChange={setDevice} options={[{value:"auto",label:"自动（GPU 优先）"},{value:"webgpu",label:"WebGPU"},{value:"wasm",label:"CPU / WASM"}]}/></div>
                <label>每条字幕最大字符 <CaptionNumberField label="每条字幕最大字符" min={8} max={120} value={maxChars} disabled={busy} onChange={v=>{if(v!==null)setMaxChars(Math.min(120,Math.max(8,Math.round(v))))}}/></label>
              </div>
              <div className="transcribe-bottom"><div className="transcribe-helper"><Info size={15}/><span>首次转录需下载模型。</span></div>
                {busy?<button className="btn danger-ghost" onClick={cancelTask}><X size={15}/>取消任务</button>:<CaptionButton primary disabled={!file} onClick={()=>void startTranscription()}><WandSparkles size={16}/>{cues.length?'重新生成字幕':'开始自动转录'}</CaptionButton>}</div>
              {transcriber.state.phase==='loading'&&<div className="task-status"><LoaderCircle className="spin" size={15}/>正在准备模型 {Math.round(transcriber.state.progress)}% <CaptionProgress value={transcriber.state.progress} label="转录进度"/></div>}
              {transcriber.state.phase==='extracting'&&<div className="task-status"><LoaderCircle className="spin" size={15}/>正在从媒体分段提取音轨 · {Math.round(transcriber.state.progress)}% <CaptionProgress value={transcriber.state.progress} label="转录进度"/></div>}
              {transcriber.state.phase==='running'&&<div className="task-status"><LoaderCircle className="spin" size={15}/>正在使用 {transcriber.state.device==='webgpu'?'WebGPU':'WASM'} 分段识别 · {Math.round(transcriber.state.progress)}% · {transcriber.state.segments} 段完成 <CaptionProgress value={transcriber.state.progress} label="转录进度"/> {transcriber.state.partial&&<span className="transcript-snippet">{transcriber.state.partial}</span>}</div>}
              {transcriber.state.phase==='done'&&transcriber.state.segments===0&&<div className="task-status failed"><AlertTriangle size={15}/>未检测到语音，未生成字幕 · {transcriber.state.seconds.toFixed(1)} 秒。请确认视频含有人声音轨，或更换识别语言/模型后重试</div>}
              {transcriber.state.phase==='done'&&transcriber.state.segments>0&&<div className="task-status done"><Check size={15}/>处理完成 · {transcriber.state.segments} 个识别分段 · {transcriber.state.seconds.toFixed(1)} 秒</div>}
              {transcriber.state.phase==='error'&&<div className="task-status failed"><AlertTriangle size={15}/>{transcriber.state.message}</div>}
            </section>
            </Tabs.Panel>
            <Tabs.Panel value="cues" className="caption-tab-content caption-cues-panel">
              {(cues.length>0||canUndo||canRedo)&&<div className="side-tools"><div className="subtitle-search"><Search size={15}/><input ref={searchInput} placeholder="搜索字幕" aria-label="搜索字幕" value={query} onChange={e=>changeQuery(e.target.value)}/></div><div className="history-buttons"><button className="icon-btn" disabled={!canUndo} onClick={undo} title="撤销 (Ctrl+Z)"><Undo2 size={16}/></button><button className="icon-btn" disabled={!canRedo} onClick={redo} title="重做"><Redo2 size={16}/></button></div></div>}
              <ReviewTools cues={cues} query={query} onlyIssues={onlyIssues} followPlayback={followPlayback} selectedId={selectedId}
                review={review} visibleCues={shown} batchMode={batchMode} onOpenBatch={()=>{setBatchMode(true);setFollowPlayback(false)}} onToggleIssues={changeIssueFilter} onFollowPlayback={setFollowPlayback} onNavigate={reviewNavigate} onChange={setCues}/>
              {onlyIssues&&<div className="cue-quality-tools"><CaptionSelect label="字幕问题类型" value={issueKind} options={[{value:'all',label:'全部问题 · '+review.affected},...(Object.entries(issueNames) as [Issue,string][]).map(([value,label])=>({value,label:label+' · '+review.counts[value]}))]} onChange={value=>{setIssueKind(value);setCuePage(0)}}/><button className="review-chip" onClick={exportQuality}>导出质量报告</button></div>}
              {batchMode&&<BatchCueTools cues={cues} page={pageCues} shown={shown} selected={batchIds} onSelect={setBatchIds} onChange={setCues} onClose={closeBatch}/>}

              {cues.length>0&&<div className="cue-stats"><span>{shown.length} / {cues.length} 条字幕</span><div className="cue-pagination"><button disabled={currentPage===0} title="上一页字幕" aria-label="上一页字幕" onClick={()=>browsePage(currentPage-1)}>‹</button>{pageCount>1?<label className="cue-page-jump"><input aria-label="字幕页码" inputMode="numeric" value={pageDraft??String(currentPage+1)} onChange={e=>setPageDraft(e.target.value)} onBlur={commitPage} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape')setPageDraft(null)}}/><span>/{pageCount}</span></label>:<span>1/1</span>}<button disabled={currentPage>=pageCount-1} title="下一页字幕" aria-label="下一页字幕" onClick={()=>browsePage(currentPage+1)}>›</button></div><span className={problemCount?'issue-count':''}>{problemCount?<AlertTriangle size={13}/>:<Check size={13}/>} {cues.length?(problemCount?problemCount+' 项问题':'已检查'):'—'}</span></div>}
              <div className="cue-list" ref={cueListRef}>
                {!cues.length?<div className="empty-cues"><div className="caption-empty-cue-icon"><Subtitles size={25}/></div><h3>还没有字幕</h3><p>选择一种方式开始编辑。<br/>已有字幕可直接导入，无需打开视频。</p><div className="caption-empty-cue-actions"><CaptionButton onClick={()=>captionsInput.current?.click()}>导入 SRT / VTT</CaptionButton><CaptionButton onClick={()=>setTab('transcribe')}><AudioLines size={14}/>语音转录</CaptionButton></div></div>:shown.length===0?<div className="empty-cues"><Search size={22}/>没有匹配的字幕</div>:
                  pageCues.map((c)=>{const index=cueIndex.get(c.id)??-1,issues=review.byId.get(c.id)??[];return <article key={c.id} data-cue-id={c.id} data-current={activeCue?.id===c.id} className={`cue-row ${selectedId===c.id?'selected':''} ${activeCue?.id===c.id?'playing':''}`} onClick={()=>setSelectedId(c.id)}>
                    <div className="cue-row-top">{batchMode&&<CaptionCheckbox label={'选择第 '+(index+1)+' 条字幕'} checked={batchIds.has(c.id)} onChange={checked=>setBatchIds(old=>{const next=new Set(old);if(checked)next.add(c.id);else next.delete(c.id);return next})}/>}<button className="cue-number" onClick={e=>{e.stopPropagation();seek(c.start);setSelectedId(c.id)}}>{String(index+1).padStart(2,'0')}</button><span className="cue-duration" title="字幕持续时间">{(c.end-c.start).toFixed(2)}s</span>{activeCue?.id===c.id&&<span className="cue-current-indicator" title="当前播放位置对应的字幕"><span/>当前</span>}<div className="cue-row-actions"><button title="在播放位置拆分" aria-label="在播放位置拆分字幕" disabled={time-c.start<.08||c.end-time<.08||Array.from(c.text).length<2} onClick={()=>setCues(xs=>splitCue(xs,c.id,time))}><Scissors size={14}/></button><button title="与下一条合并" disabled={index===cues.length-1} onClick={()=>setCues(xs=>mergeNext(xs,c.id))}><Split size={14}/></button><button title="新增下一条" onClick={()=>insertAfter(c.id)}><Plus size={14}/></button><button title="删除字幕" onClick={()=>setCues(xs=>xs.filter(x=>x.id!==c.id))}><Trash2 size={14}/></button></div></div>
                    <textarea aria-label={`第 ${index+1} 条字幕`} rows={Math.max(1,Math.min(5,c.text.split(/\r?\n/).reduce((total,line)=>total+Math.max(1,Math.ceil(Array.from(line).length/30)),0)))} value={c.text} onChange={e=>updateCue(c.id,{text:e.target.value})} onFocus={()=>setSelectedId(c.id)}/>
                    <div className="cue-row-bottom"><TimeEditor label="开始时间" time={c.start} onCommit={v=>updateCue(c.id,{start:v})}/><span className="cue-time-divider" aria-hidden="true">→</span><TimeEditor label="结束时间" time={c.end} onCommit={v=>updateCue(c.id,{end:v})}/><button className="cue-seek" onClick={()=>{seek(c.start);setSelectedId(c.id)}} title="跳转到字幕" aria-label="跳转到字幕"><Play size={12}/></button></div>
                    {issues.length>0&&<div className="cue-issues">{issues.map(issue=><span key={issue}>{issueNames[issue]}</span>)}</div>}
                  </article>})}
              </div>
              <div className="cue-footer">{cues.length>0&&<div className="shift-controls"><span>整体偏移</span><CaptionNumberField label="偏移秒数" min={0} step={.1} compact value={shift===""?null:Number(shift)} onChange={v=>setShift(v===null?"":String(v))}/><span>秒</span><button onClick={()=>setCues(c=>shiftCues(c,-(Number(shift)||0)))} title="提前字幕">−</button><button onClick={()=>setCues(c=>shiftCues(c,Number(shift)||0))} title="延后字幕">+</button></div>}<CaptionButton full onClick={()=>insertAfter(cues[cues.length-1]?.id)}><Plus size={15}/>新增字幕</CaptionButton></div>
            </Tabs.Panel>
            <Tabs.Panel value="style" className="style-editor caption-tab-content">
              <div className="caption-tool-heading"><div><strong>预览样式</strong><p>调整字幕在视频中的显示效果。</p></div></div><div className="caption-style-sample" data-position={style.position} aria-label="字幕样式示意"><span style={{color:style.textColor,backgroundColor:colorAlpha(style.boxColor,style.boxOpacity),fontWeight:style.bold?700:400,fontSize:Math.max(12,Math.min(22,style.fontSize/4))}}>字幕样式示意</span></div>
              <div className="style-fields">
                <label>字号 <div className="size-range"><input type="range" min={24} max={92} value={style.fontSize} onChange={e=>setStyle(s=>({...s,fontSize:Number(e.target.value)}))}/><output>{style.fontSize}px</output></div></label>
                <label>文字颜色 <input type="color" value={style.textColor} onChange={e=>setStyle(s=>({...s,textColor:e.target.value}))}/></label>
                <label>背景颜色 <input type="color" value={style.boxColor} onChange={e=>setStyle(s=>({...s,boxColor:e.target.value}))}/></label>
                <label>背景透明度 <div className="size-range"><input type="range" min={0} max={100} value={style.boxOpacity*100} onChange={e=>setStyle(s=>({...s,boxOpacity:Number(e.target.value)/100}))}/><output>{Math.round(style.boxOpacity*100)}%</output></div></label>
                <div className="caption-field"><span>字幕位置</span><CaptionSelect<CaptionStyle["position"]> label="字幕位置" value={style.position} onChange={position=>setStyle(s=>({...s,position}))} options={[{value:"bottom",label:"底部居中"},{value:"middle",label:"画面居中"},{value:"top",label:"顶部居中"}]}/></div>
                <div className="switch-row"><label htmlFor="caption-bold">文字加粗</label><CaptionCheckbox id="caption-bold" label="文字加粗" checked={style.bold} onChange={bold=>setStyle(s=>({...s,bold}))}/></div>
              </div>
              <CaptionButton full onClick={()=>setStyle(defaultStyle)}>恢复默认样式</CaptionButton>
              <div className="style-note"><Info size={15}/> 浏览器字幕预览与 FFmpeg 烧录可能存在字体度量差异。中文烧录建议手动选择支持中文的字体文件。</div>
            </Tabs.Panel>
            <Tabs.Panel value="export" className="export-editor caption-tab-content">
              <div className="caption-tool-heading"><div><strong>导出字幕</strong><p>选择字幕格式，或保存可恢复的工程。</p></div></div>
              <div className="export-grid"><button disabled={!cues.length} onClick={()=>exportAs('srt')}><FileText size={22}/><strong>SRT</strong><small>通用字幕文件</small><Download size={15}/></button><button disabled={!cues.length} onClick={()=>exportAs('vtt')}><FileText size={22}/><strong>VTT</strong><small>网页视频字幕</small><Download size={15}/></button></div>
              <CaptionButton full onClick={exportProject}><HardDriveDownload size={16}/>导出可恢复的 JSON 工程</CaptionButton>
              <div className="section-subheading render-heading"><strong>烧录字幕到视频</strong><small>实验功能 · 适合短视频</small></div>
              <button className="file-pick" onClick={()=>fontInput.current?.click()}><Languages size={17}/>{font?.name||'选择中文字体 .ttf / .otf（推荐）'}<ChevronDown size={14}/></button>
              {renderState.phase==='working'?<div className="render-progress"><CaptionProgress value={renderState.progress} max={1} label="烧录进度"/><span>{renderState.message} {Math.round(renderState.progress*100)}%</span><CaptionButton full onClick={()=>renderAbort.current?.abort()}>取消烧录</CaptionButton></div>:<CaptionButton primary full disabled={!isVideo||!cues.length} onClick={()=>void renderVideo()}><FileVideo size={16}/>生成带字幕 MP4</CaptionButton>}
              {renderState.phase==='error'&&<div className="style-note warning">{renderState.message}</div>}
              {renderState.message&&renderState.phase==='idle'&&<div className="task-status done"><Check size={15}/>{renderState.message}</div>}
              <div className="style-note"><AlertTriangle size={15}/> 实验性烧录：最大 64 MiB、5 分钟、1080p 像素预算，仍可能占用大量内存。长视频建议使用软字幕封装或桌面 FFmpeg。</div>
            </Tabs.Panel>
            </Tabs.Root>
          </aside>}/>
        
        <div className="bottom-meta"><div><Clock3 size={14}/> {effectiveDuration?`媒体时长 ${fmt(effectiveDuration,'vtt')}`:'等待媒体'} <span className="dot">·</span>{selectedCue?`已选中第 ${(cueIndex.get(selectedId??'')??-1)+1} 条字幕`:'未选择字幕'}</div><div><a href="https://github.com/sudesh1456/whisper-caption-editor" target="_blank" rel="noreferrer">原项目 / MIT</a></div></div>
      </main>
    </div>
    {shortcutsOpen&&<div className="shortcut-scrim" onMouseDown={e=>{if(e.target===e.currentTarget)setShortcutsOpen(false)}}>
      <div className="shortcut-dialog" role="dialog" aria-modal="true" aria-label="键盘快捷键">
        <div className="shortcut-heading"><div><Keyboard size={20}/><strong>键盘快捷键</strong></div><button aria-label="关闭快捷键" onClick={()=>setShortcutsOpen(false)}><X size={18}/></button></div>
        <div className="shortcut-grid"><span>播放 / 暂停</span><kbd>Space</kbd><span>后退 / 前进 5 秒</span><div><kbd>J</kbd> <kbd>L</kbd></div><span>播放器聚焦：静音 / 全屏</span><div><kbd>M</kbd> <kbd>F</kbd></div><span>播放器聚焦：音量</span><div><kbd>↑</kbd> <kbd>↓</kbd></div><span>查找字幕</span><kbd>Ctrl / ⌘ + K</kbd><span>撤销</span><kbd>Ctrl / ⌘ + Z</kbd><span>重做</span><kbd>Ctrl / ⌘ + Shift + Z</kbd><span>查看帮助</span><kbd>?</kbd></div>
        <p>编辑文本时不会触发播放快捷键，支持时间轴拖拽校时。</p>
      </div>
    </div>}
  </div>;
}

function TimeEditor({time,label,onCommit}:{time:number;label:string;onCommit:(time:number)=>void}){
  const [draft,setDraft]=useState<string|null>(null);
  const commit=()=>{if(draft!==null){const value=parseTime(draft);if(Number.isFinite(value)&&value>=0)onCommit(round3(value));setDraft(null)}};
  return <input className="time-input" aria-label={label} title={label} value={draft??fmt(time,'vtt')} onChange={e=>setDraft(e.target.value)} onBlur={commit} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape')setDraft(null)}}/>;
}
function colorAlpha(hex:string,a:number){const h=hex.replace('#','');return `rgba(${parseInt(h.slice(0,2),16)},${parseInt(h.slice(2,4),16)},${parseInt(h.slice(4,6),16)},${a})`}
