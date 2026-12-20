'use strict';
const $=id=>document.getElementById(id), $$=s=>[...document.querySelectorAll(s)], fmt=n=>Number.isFinite(n)&&n>=0?Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0'):'0:00', clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
let tracks=[], queue=[], filter='all', db, activeEdit, audioCtx, audioReady, masterGain, limiterNode, masterAnalyser, eq={}, stageWindow=null, stageVideos=[], stageIds=[], stageBlank=null, toastTimer, importBusy=false;
const appleMobile=/iPad|iPhone|iPod/i.test(navigator.userAgent)||(/Mac/i.test(navigator.platform||navigator.userAgent)&&navigator.maxTouchPoints>1);
const isPad=/iPad/i.test(navigator.userAgent)||(/Mac/i.test(navigator.platform||navigator.userAgent)&&navigator.maxTouchPoints>1);
const sessionKey=isPad?'ipad-test-session':'above-stage-session';
let state={deckIds:[null,null],queue:[],settings:{},autonext:false};try{Object.assign(state,JSON.parse(localStorage.getItem(sessionKey)||localStorage.getItem('above-stage-session')||'{}'));}catch{}
let savedSets=Array.isArray(state.savedSets)?state.savedSets:[];
// iPadOS uses a desktop-style user agent in Safari; also cover iPhone and home-screen PWAs.

const decks=[0,1].map(i=>({i,el:$('video'+i),track:null,url:null,pitch:0,tempo:100,vol:85,peaks:null,gain:null,analyser:null,processor:null,loaded:false,loadToken:0,yt:null,ytReady:false,ytState:-1,ytEnded:false,ytStartTimer:0,ytLastStart:0,ytLastPause:0,ytManualPause:0,ytMixerMuted:false,ytVolumeTarget:null}));
const trackBy=id=>tracks.find(t=>t.id===id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function toast(msg){$('toast').textContent=msg;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3100);}
function currentStatus(msg){$('status').textContent=msg;}
function save(){try{localStorage.setItem(sessionKey,JSON.stringify({deckIds:decks.map(d=>d.track?.id||null),deckPrefs:decks.map(d=>({pitch:d.pitch,tempo:d.tempo,vol:d.vol,lock:$('lock'+d.i).checked,loop:$('loop'+d.i).checked})),queue:queue.map(q=>q.trackId),savedSets,autonext:$('autonext').checked,settings:{cross:$('crossfade').value,master:$('master').value,low:$('low').value,mid:$('mid').value,high:$('high').value,limiter:$('limiter').checked}}))}catch{}}
function dbOpen(){return new Promise((res,rej)=>{const req=indexedDB.open('above-stage-media',1);req.onupgradeneeded=()=>req.result.createObjectStore('tracks',{keyPath:'id'});req.onsuccess=()=>res(req.result);req.onerror=()=>rej(req.error)})}
function getAll(){return new Promise((res,rej)=>{const r=db.transaction('tracks').objectStore('tracks').getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function write(t){return new Promise((res,rej)=>{if(!db){res();return}const tr=db.transaction('tracks','readwrite');tr.objectStore('tracks').put(t);tr.oncomplete=()=>res();tr.onerror=()=>rej(tr.error);tr.onabort=()=>rej(tr.error)})}
function removeDb(id){return new Promise((res,rej)=>{if(!db){res();return}const tr=db.transaction('tracks','readwrite');tr.objectStore('tracks').delete(id);tr.oncomplete=()=>res();tr.onerror=()=>rej(tr.error)})}
function durationOf(file){return new Promise(res=>{let el=document.createElement('video'),u=URL.createObjectURL(file),finished=false;const done=n=>{if(finished)return;finished=true;clearTimeout(timer);el.removeAttribute('src');el.load();URL.revokeObjectURL(u);res(n)};el.preload='metadata';el.onloadedmetadata=()=>done(el.duration||0);el.onerror=()=>done(0);const timer=setTimeout(()=>done(0),4500);el.src=u})}
function validFile(f){return /^(audio|video)\//.test(f.type)||/\.(mp3|wav|m4a|flac|aac|ogg|opus|mp4|webm|mov|m4v|aiff)$/i.test(f.name)}
async function importFiles(files){if(importBusy){toast('Espera a que termine la importación.');return}let list=[...files].filter(validFile);if(!list.length){toast('No se encontraron archivos de audio o video compatibles.');return}importBusy=true;let added=0,failed=0;for(let f of list){if(tracks.some(t=>t.filename===f.name&&t.size===f.size&&t.lastModified===f.lastModified))continue;const basename=f.name.replace(/\.[^.]+$/,'').replaceAll('_',' ').trim(), parts=basename.split(/\s+-\s+/), t={id:crypto.randomUUID?crypto.randomUUID():Date.now()+'-'+Math.random(),title:parts.length>1?parts.slice(1).join(' - '):basename,artist:parts.length>1?parts[0]:'',filename:f.name,folder:f.webkitRelativePath?.split('/').slice(0,-1).join('/')||'',type:f.type.startsWith('video/')||/\.(mp4|webm|mov|m4v)$/i.test(f.name)?'video':'audio',file:f,size:f.size,lastModified:f.lastModified,created:Date.now(),key:'',bpm:'',notes:'',favorite:false,duration:0};currentStatus('IMPORTANDO '+(added+failed+1)+' / '+list.length);t.duration=await durationOf(f);try{await write(t)}catch(e){failed++;}tracks.push(t);added++;renderLibrary();}importBusy=false;currentStatus('SESIÓN LISTA');toast(added?added+' pista'+(added===1?'':'s')+' importada'+(added===1?'':'s')+(failed?' · '+failed+' solo en esta sesión por falta de almacenamiento':''):'Las pistas ya estaban en el repertorio.');renderLibrary();updateStorage();}
function renderLibrary(){const q=$('search').value.trim().toLocaleLowerCase('es');let folder=$('folderFilter').value;const folders=[...new Set(tracks.map(t=>t.folder).filter(Boolean))].sort();$('folderFilter').classList.toggle('hidden',!folders.length);$('folderFilter').innerHTML='<option value="">Todas las carpetas</option>'+folders.map(f=>'<option value="'+esc(f)+'">'+esc(f)+'</option>').join('');$('folderFilter').value=folders.includes(folder)?folder:'';folder=$('folderFilter').value;let out=tracks.filter(t=>(!folder||t.folder===folder)&&(filter==='all'||filter==='fav'&&t.favorite||filter===t.type)&&(!q||[t.title,t.artist,t.filename,t.folder,t.key,t.notes].join(' ').toLocaleLowerCase('es').includes(q)));let sort=$('sort').value;out.sort((a,b)=>sort==='added'?b.created-a.created:String(a[sort]||'').localeCompare(String(b[sort]||''),'es'));$('trackcount').textContent=tracks.length+' pista'+(tracks.length===1?'':'s');$('tracks').innerHTML=out.map(t=>'<tr><td><button class="fav '+(t.favorite?'on':'')+'" data-lib="fav" data-id="'+esc(t.id)+'" aria-label="Alternar favorita">'+(t.favorite?'★':'☆')+'</button></td><td><div class="trackname" title="'+esc(t.title)+'">'+esc(t.title)+(t.type==='youtube'?'<span class="yt-tag">YT</span>':'')+'</div><div class="subtrack" title="'+esc(t.filename)+'">'+esc(t.artist||t.folder||t.filename)+'</div></td><td>'+esc(t.key||'—')+'</td><td>'+esc(t.bpm||'—')+'</td><td>'+fmt(t.duration)+'</td><td><div class="rowactions"><button class="rowaction a" data-lib="load0" data-id="'+esc(t.id)+'" aria-label="Cargar en A">A</button><button class="rowaction b" data-lib="load1" data-id="'+esc(t.id)+'" aria-label="Cargar en B">B</button><button class="rowaction q" data-lib="queue" data-id="'+esc(t.id)+'" aria-label="Agregar al setlist">+</button><button class="rowaction edit" data-lib="edit" data-id="'+esc(t.id)+'" aria-label="Editar pista">···</button></div></td></tr>').join('');$('empty').classList.toggle('hidden',out.length>0);$('empty').querySelector('h3').textContent=tracks.length?'No hay coincidencias':'Tu música comienza aquí';$('empty').querySelector('p').textContent=tracks.length?'Prueba otra búsqueda o filtro.':'Arrastra archivos de audio o video, o importa una carpeta completa.';$('emptyimport').classList.toggle('hidden',!!tracks.length);$('empty').querySelector('small').classList.toggle('hidden',!!tracks.length);}
function renderQueue(){$('queuecount').textContent=queue.length+' pista'+(queue.length===1?'':'s');$('queueduration').textContent=fmt(queue.reduce((s,x)=>s+(trackBy(x.trackId)?.duration||0),0));$('queueempty').classList.toggle('hidden',queue.length>0);$('qnext').disabled=!queue.length;$('queueitems').innerHTML=queue.map((x,i)=>{let t=trackBy(x.trackId);if(!t)return '';return '<div class="queueentry"><span>'+String(i+1).padStart(2,'0')+'</span><div><strong>'+esc(t.title)+'</strong><small>'+esc(t.artist||t.type.toUpperCase())+' · '+fmt(t.duration)+'</small></div><div class="qactions"><button data-q="up" data-n="'+i+'" title="Subir">↑</button><button data-q="down" data-n="'+i+'" title="Bajar">↓</button><button data-q="del" data-n="'+i+'" title="Quitar">×</button></div></div>'}).join('');save()}
function renderSavedSets(){const sel=$('savedSets');sel.innerHTML='<option value="">Setlists guardados</option>'+savedSets.map((x,i)=>'<option value="'+i+'">'+esc(x.name)+' ('+x.ids.length+')</option>').join('')}
$('saveSet').onclick=()=>{if(!queue.length){toast('Agrega pistas al setlist primero.');return}let name=prompt('Nombre del setlist','Show '+new Date().toLocaleDateString('es-MX'));if(!name?.trim())return;let existing=savedSets.find(x=>x.name===name.trim());if(existing){if(!confirm('¿Reemplazar este setlist?'))return;existing.ids=queue.map(q=>q.trackId)}else savedSets.push({name:name.trim(),ids:queue.map(q=>q.trackId)});renderSavedSets();save();toast('Setlist guardado')};
$('savedSets').onchange=()=>{if($('savedSets').value==='')return;let x=savedSets[+$('savedSets').value];if(x&&(!queue.length||confirm('¿Cargar '+x.name+' y sustituir el setlist actual?'))){queue=x.ids.filter(id=>trackBy(id)).map(trackId=>({trackId}));renderQueue();toast('Setlist cargado')}$('savedSets').value=''};
function updateStorage(){let bytes=tracks.reduce((s,t)=>s+(t.size||0),0);$('storage').textContent=bytes?(bytes/1048576).toFixed(1)+' MB · repertorio local':'Almacenamiento local'}
async function initAudio(){if(audioReady)return audioReady;audioReady=(async()=>{const C=window.AudioContext||window.webkitAudioContext;if(!C)throw Error('Web Audio no disponible');audioCtx=new C({latencyHint:'interactive'});masterGain=audioCtx.createGain();masterAnalyser=audioCtx.createAnalyser();masterAnalyser.fftSize=512;eq.low=audioCtx.createBiquadFilter();eq.low.type='lowshelf';eq.low.frequency.value=200;eq.mid=audioCtx.createBiquadFilter();eq.mid.type='peaking';eq.mid.frequency.value=1000;eq.mid.Q.value=0.8;eq.high=audioCtx.createBiquadFilter();eq.high.type='highshelf';eq.high.frequency.value=4500;limiterNode=audioCtx.createDynamicsCompressor();limiterNode.threshold.value=-3;limiterNode.knee.value=1;limiterNode.ratio.value=18;limiterNode.attack.value=.003;limiterNode.release.value=.12;masterGain.connect(eq.low).connect(eq.mid).connect(eq.high).connect(limiterNode).connect(masterAnalyser).connect(audioCtx.destination);
 let pw=false;try{await audioCtx.audioWorklet.addModule('pitch.js');pw=true;$('pitchStatus').textContent='Motor Web Audio activo. El tono se ajusta independientemente del tempo. Para mejor calidad, prepara los cambios antes de reproducir.'}catch(e){$('pitchStatus').textContent='El navegador no permite AudioWorklet; el ajuste de tono independiente no está disponible.'}
 for(let d of decks){const src=audioCtx.createMediaElementSource(d.el);d.analyser=audioCtx.createAnalyser();d.analyser.fftSize=512;d.gain=audioCtx.createGain();if(pw){d.processor=new AudioWorkletNode(audioCtx,'stage-pitch',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2]});src.connect(d.processor).connect(d.analyser)}else src.connect(d.analyser);d.analyser.connect(d.gain).connect(masterGain);applyPitch(d);}
 applyMixer();if(audioCtx.state==='suspended')await audioCtx.resume();return true;})();try{return await audioReady}catch(e){audioReady=null;throw e}}
async function ensureAudio(){try{await initAudio();if(audioCtx?.state!=='running')await audioCtx.resume();return true}catch(e){toast('No se pudo inicializar el audio: '+e.message);return false}}
// Both decks follow one angle, even during fast reversals.
let phase=0;
function mixGain(i){
 const p=phase??0;
 return Math.sin((i?p:1-p)*Math.PI/2);
}
function renderCross(){
 const bar=$('crossfade');
 const x=+bar.value/100;
 phase=x;
 const m=+$('master').value/100;
 $('mixval').textContent=x===0?'A':x===1?'B':Math.round(100-x*100)+' / '+Math.round(x*100);
 decks.forEach((d,i)=>{
  const gain=d.vol/100*mixGain(i);
  if(d.gain&&audioCtx)d.gain.gain.setTargetAtTime(gain,audioCtx.currentTime,.015);
  if(isYT(d)&&d.ytReady)applyYTGain(d,gain*m*100);
 });
}
function applyMixer(){
 for(const id of ['volume0','volume1','master','crossfade']){
  const input=$(id);
  input.parentElement.style.setProperty('--p',input.value+'%');
 }
 for(const id of ['low','mid','high'])$(id).parentElement.style.setProperty('--ang',(135+11.25*$(id).value)+'deg');

 const m=+$('master').value/100;
 $('masterval').textContent=Math.round(m*100)+'%';
 decks.forEach((d,i)=>{d.vol=+$('volume'+i).value;$('volval'+i).textContent=d.vol+'%'});
 renderCross();
 if(masterGain)masterGain.gain.setTargetAtTime(m,audioCtx.currentTime,.015);for(let k of ['low','mid','high']){const v=+$ (k).value;$(k+'val').textContent=(v>0?'+':'')+v+' dB';if(eq[k])eq[k].gain.setTargetAtTime(v,audioCtx.currentTime,.03)}if(limiterNode){limiterNode.threshold.value=$('limiter').checked?-3:0;limiterNode.ratio.value=$('limiter').checked?18:1}save()}
function applyPitch(d){if(d.track?.type==='youtube'){d.pitch=0;$('pitch'+d.i).textContent='—';$('tempo'+d.i).textContent='—';save();return}d.el.preservesPitch=$('lock'+d.i).checked;d.el.webkitPreservesPitch=$('lock'+d.i).checked;d.el.playbackRate=d.tempo/100; if(d.processor) d.processor.parameters.get('semitones').setValueAtTime(d.pitch,audioCtx.currentTime);$('pitch'+d.i).textContent=(d.pitch>0?'+':'')+d.pitch;$('tempo'+d.i).textContent=d.tempo+'%';d.el.loop=$('loop'+d.i).checked;save()}
function setDeckState(d){const i=d.i, playing=d.track&&isPlaying(d),el=$('state'+i);el.textContent=playing?(isYT(d)&&d.ytMuteApplied===true?'EN VIVO · SILENCIO':'EN VIVO'):d.track?(d.track.type==='youtube'?(d.ytState===3?'CARGANDO':d.ytState===2?'PAUSADA':'YOUTUBE'):'PREPARADA'):'SIN PISTA';el.className='deckstate '+(playing?'playing':d.track?'ready':'');refreshAir(d,true);const b=document.querySelector('[data-action=play][data-i="'+i+'"]');const active=playing||(isYT(d)&&d.ytState===3);b.classList.toggle('isplaying',!!active);b.setAttribute('aria-label',(active?'Pausar ':'Reproducir ')+(i===0?'A':'B'))}
async function makePeaks(d,t,token){if(t.size>48*1024*1024||t.type==='video')return;let ctx;try{ctx=new (window.AudioContext||window.webkitAudioContext)();let buf=await ctx.decodeAudioData(await t.file.arrayBuffer());if(d.loadToken!==token)return;let data=buf.getChannelData(0),N=240,peaks=[];for(let i=0;i<N;i++){let start=Math.floor(i*data.length/N),end=Math.floor((i+1)*data.length/N),peak=0;for(let j=start;j<end;j+=Math.max(1,Math.floor((end-start)/1200)))peak=Math.max(peak,Math.abs(data[j]));peaks.push(peak)}d.peaks=peaks;$('wavehint'+d.i).classList.add('hidden');}catch{}finally{ctx?.close().catch(()=>{})}}
async function loadDeck(i,t,restoring=false){if(!t)return;const d=decks[i];if(!restoring&&d.track&&isPlaying(d)){if(!confirm('El reproductor '+(i?'B':'A')+' está sonando. ¿Reemplazar la pista?'))return false}if(t.type==='youtube')return loadYTDeck(d,t,restoring);destroyYT(d);d.el.pause();if(d.url)URL.revokeObjectURL(d.url);d.stopped=false;d.track=t;updateMixerYT();d.peaks=null;d.loadToken++;d.url=URL.createObjectURL(t.file);d.el.src=d.url;d.el.load();d.loaded=true;renderTrackLabel(i,t);$('keytag'+i).textContent='TONO '+(t.key||'—');$('bpmtag'+i).textContent='BPM '+(t.bpm||'—');$('cover'+i).classList.toggle('video',t.type==='video');$('duration'+i).textContent=fmt(t.duration);$('elapsed'+i).textContent='0:00';$('seek'+i).value=0;$('wavehint'+i).textContent=t.type==='video'?'Señal de audio en tiempo real':'Analizando pista…';$('wavehint'+i).classList.remove('hidden');if(!restoring){d.pitch=0;d.tempo=100;$('lock'+i).checked=true;$('loop'+i).checked=false;}applyPitch(d);setDeckState(d);makePeaks(d,t,d.loadToken);save();if(!restoring)toast('Cargada en '+(i?'B':'A')+': '+t.title);return true}
async function playDeck(i){const d=decks[i];if(!d.track){toast('Carga una pista del repertorio en '+(i?'B':'A')+'.');return}if(d.track.type==='youtube'){playYT(d);return}if(!d.el.paused){d.el.pause();return}if(!await ensureAudio())return;if(d.pitch&&!d.processor){d.pitch=0;applyPitch(d);toast('Este navegador no admite el cambio de tono independiente.')}try{if(d.el.ended)d.el.currentTime=0;await d.el.play();setDeckState(d)}catch(e){toast('No se puede reproducir este archivo. Comprueba su formato.');console.warn(e)}}
function stopDeck(i){const d=decks[i];if(d.track?.type==='youtube'){if(!d.ytReady){if(ytAllowed())loadYTDeck(d,d.track,true);return}clearYTStart(d);d.ytManualPause=Date.now();try{d.yt.pauseVideo();d.yt.seekTo(0,true);d.ytState=2}catch{}setDeckState(d);return}d.el.pause();try{d.el.currentTime=0}catch{}setDeckState(d)}
function cue(i){stopDeck(i)}
async function nextTrack(i,play=false){if(!queue.length){toast('El setlist está vacío.');return}const t=trackBy(queue[0].trackId);if(!t){queue.shift();renderQueue();return}const ok=await loadDeck(i,t);if(ok){queue.shift();renderQueue();if(play){if(t.type==='youtube'){ytHint(decks[i],'Siguiente pista preparada. Toca ▶ en el video para iniciarla.')}else await playDeck(i)}}}
function panic(){decks.forEach(d=>d.stopped=true);decks.forEach(d=>stopDeck(d.i));toast('Audio detenido');currentStatus('SESIÓN DETENIDA')}
function handleAction(a,i){let d=decks[i];if(d.track?.type==='youtube'&&(a.startsWith('pitch')||a.startsWith('tempo')||a==='reset')){toast('Tono y tempo avanzados solo en archivos locales.');return}if(a==='play')playDeck(i);else if(a==='cue')cue(i);else if(a==='stop')stopDeck(i);else if(a==='next')nextTrack(i);else if(a==='reset'){d.pitch=0;d.tempo=100;$('lock'+i).checked=true;applyPitch(d)}else if(a.startsWith('pitch')){if(!d.track){toast('Carga una pista primero.');return}d.pitch=clamp(d.pitch+(a.endsWith('+')?1:-1),-12,12);applyPitch(d);if(audioReady&&!d.processor)toast('Cambio de tono no disponible en este navegador.')}else if(a.startsWith('tempo')){d.tempo=clamp(d.tempo+(a.endsWith('+')?2:-2),50,150);applyPitch(d)}}
function drawWave(d){let c=$('wave'+d.i),r=c.getBoundingClientRect();if(!r.width)return;const ratio=Math.min(devicePixelRatio||1,2),W=Math.floor(r.width*ratio),H=Math.floor(r.height*ratio);if(c.width!==W||c.height!==H){c.width=W;c.height=H}let ctx=c.getContext('2d'),light=document.documentElement.dataset.theme==='light',color=d.i?(light?'#3144ba':'#8c9dff'):(light?'#4d5e91':'#d8e0ff');ctx.clearRect(0,0,W,H);ctx.strokeStyle=light?'#d9deed':'#28263e';ctx.lineWidth=1;for(let j=0;j<9;j++){let x=j*W/8;ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke()}ctx.strokeStyle=light?'#afb9cb':'#35334d';ctx.beginPath();ctx.moveTo(0,H/2);ctx.lineTo(W,H/2);ctx.stroke();let progress=d.el.duration?d.el.currentTime/d.el.duration:0;const count=112,barW=W/count;let data=null;if(!d.peaks&&d.analyser&&d.track&&!d.el.paused){data=new Uint8Array(d.analyser.frequencyBinCount);d.analyser.getByteFrequencyData(data);$('wavehint'+d.i).classList.add('hidden')}for(let j=0;j<count;j++){let p=d.peaks?d.peaks[Math.floor(j*d.peaks.length/count)]:data?data[Math.floor(j*data.length/count)]/255:0.025;let h=Math.max(2*ratio,p*(H-12));ctx.fillStyle=j/count<=progress&&d.track?color:(d.peaks||data)?(light?'#8894b5':'#55597f'):(light?'#ccd3e1':'#3c3e58');ctx.fillRect(j*barW+1,H/2-h/2,Math.max(1,barW-2*ratio),h)}if(d.track){ctx.fillStyle=color;ctx.fillRect(Math.min(W-2,W*progress),0,2*ratio,H)}}
function meter(an){if(!an)return 0;let b=new Float32Array(an.fftSize);an.getFloatTimeDomainData(b);return clamp(Math.sqrt(b.reduce((s,x)=>s+x*x,0)/b.length)*185,0,100)}
function stageTick(){if(!stageWindow||stageWindow.closed)return;try{const x=+$('crossfade').value/100;let opacity=[1-x,x],any=false;for(let d of decks){let v=stageVideos[d.i];if(!v)continue;let isVideo=d.track?.type==='video';if(isVideo&&stageIds[d.i]!==d.url){v.src=d.url;stageIds[d.i]=d.url;}if(!isVideo&&stageIds[d.i]){v.pause();v.removeAttribute('src');v.load();stageIds[d.i]=null}v.style.opacity=isVideo?opacity[d.i]:0;if(isVideo&&opacity[d.i]>0.02)any=true;if(isVideo){if(Math.abs(v.currentTime-d.el.currentTime)>.3&&v.readyState>0)v.currentTime=d.el.currentTime;v.playbackRate=d.el.playbackRate;if(d.el.paused&&!v.paused)v.pause();else if(!d.el.paused&&v.paused)v.play().catch(()=>{})}}stageBlank.style.display=any?'none':'grid';stageBlank.querySelector('h1').textContent=decks[+$('crossfade').value>=50?1:0].track?.title||'ABOVE STAGE'}catch{}}
function tick(){for(let d of decks){refreshAir(d);let i=d.i;if(d.track?.type==='youtube'){tickYT(d);$('meter'+i).style.height='0%';continue;}let duration=d.el.duration; if(d.track){$('elapsed'+i).textContent=fmt(d.el.currentTime);$('duration'+i).textContent=fmt(duration||d.track.duration);if(Number.isFinite(duration)&&duration>0)$('seek'+i).value=d.el.currentTime/duration*1000;}drawWave(d);$('meter'+i).style.height=meter(d.analyser)+'%';} $('meterM').style.height=meter(masterAnalyser)+'%';stageTick();requestAnimationFrame(tick)}
function openStage(){if(decks.some(d=>d.track?.type==='youtube')){openLyrics(preferredYT());return}if(stageWindow&&!stageWindow.closed){stageWindow.focus();return}stageWindow=window.open('','aboveStageScreen','popup,width=1000,height=650');if(!stageWindow){toast('Permite ventanas emergentes para mostrar el karaoke.');return}let doc=stageWindow.document;doc.open();doc.write('<!doctype html><html><head><meta charset="utf-8"><title>Above Stage · Pantalla</title><style>*{box-sizing:border-box}body{margin:0;background:#000;color:white;font-family:system-ui;overflow:hidden}video{width:100vw;height:100vh;object-fit:contain;position:absolute;inset:0}#blank{position:absolute;inset:0;display:grid;place-content:center;text-align:center;background:#080c13}h1{font-size:clamp(26px,5vw,68px);letter-spacing:-.04em}small{color:#9aafbf;letter-spacing:.22em}button{position:absolute;bottom:18px;right:18px;background:#222a;color:white;border:1px solid #555;border-radius:8px;padding:10px 15px;cursor:pointer;z-index:5}button:hover{background:#555}</style></head><body><video muted playsinline id="screenA"></video><video muted playsinline id="screenB"></video><div id="blank"><h1>ABOVE STAGE</h1><small>LIVE PERFORMANCE</small></div><button id="goFull">Pantalla completa</button></body></html>');doc.close();stageVideos=[doc.getElementById('screenA'),doc.getElementById('screenB')];stageIds=[null,null];stageBlank=doc.getElementById('blank');stageVideos.forEach(v=>v.muted=true);doc.getElementById('goFull').onclick=()=>doc.documentElement.requestFullscreen?.().catch(()=>{});toast('Mueve la ventana al segundo monitor.');stageTick()}
function editTrack(t){activeEdit=t.id;$('editTitle').value=t.title;$('editArtist').value=t.artist;$('editKey').value=t.key;$('editBpm').value=t.bpm;$('editNotes').value=t.notes||'';$('editDialog').showModal()}
async function updateTrack(t){try{await write(t)}catch{toast('No se guardó el cambio fuera de esta sesión.')}renderLibrary();renderQueue();for(let d of decks)if(d.track?.id===t.id){renderTrackLabel(d.i,t);$('keytag'+d.i).textContent=t.type==='youtube'?'STREAMING':'TONO '+(t.key||'—');$('bpmtag'+d.i).textContent=t.type==='youtube'?'ONLINE':'BPM '+(t.bpm||'—')}}
function clearDeck(d){stopDeck(d.i);destroyYT(d);if(d.url)URL.revokeObjectURL(d.url);d.stopped=false;d.track=null;updateMixerYT();d.url=null;d.peaks=null;d.loadToken++;d.el.removeAttribute('src');d.el.load();$('cover'+d.i).classList.remove('video');$('title'+d.i).textContent=d.i?'Prepara la siguiente':'Carga una pista';$('artist'+d.i).textContent='Audio o video de tu equipo';$('keytag'+d.i).textContent='TONO —';$('bpmtag'+d.i).textContent='BPM —';$('duration'+d.i).textContent='0:00';$('elapsed'+d.i).textContent='0:00';$('seek'+d.i).value=0;$('wavehint'+d.i).textContent='La forma de onda aparecerá aquí';$('wavehint'+d.i).classList.remove('hidden');setDeckState(d)}
async function populateOutputs(){const select=$('outputs');try{let devices=await navigator.mediaDevices.enumerateDevices(),out=devices.filter(d=>d.kind==='audiooutput'&&d.deviceId&&d.deviceId!=='default');select.innerHTML='<option value="">Predeterminada del sistema</option>'+out.map((d,i)=>'<option value="'+esc(d.deviceId)+'">'+esc(d.label||'Salida '+(i+1))+'</option>').join('');if(!audioCtx?.setSinkId) $('pitchStatus').textContent+=' La selección de otra salida depende del navegador y del sistema.'; }catch{toast('Las salidas se administran desde el sistema.');}}
function exportQueue(){let data=queue.map((q,i)=>{let t=trackBy(q.trackId);return {orden:i+1,titulo:t.title,artista:t.artist,tono:t.key,bpm:t.bpm,archivo:t.filename,video:t.type==='youtube'?'https://www.youtube.com/watch?v='+t.videoId:undefined,notas:t.notes}});let u=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));let a=document.createElement('a');a.href=u;a.download='above-stage-setlist.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
$('importbtn').onclick=$('emptyimport').onclick=()=>$('fileinput').click();$('folderbtn').onclick=()=>$('folderinput').click();for(let id of ['fileinput','folderinput'])$(id).onchange=e=>{importFiles(e.target.files);e.target.value=''};
const library=$$('.library')[0];library.addEventListener('dragover',e=>{e.preventDefault();library.classList.add('drag')});library.addEventListener('dragleave',e=>{if(!library.contains(e.relatedTarget))library.classList.remove('drag')});library.addEventListener('drop',e=>{e.preventDefault();library.classList.remove('drag');importFiles(e.dataTransfer.files)});
$$('.tab').forEach(b=>b.onclick=()=>{filter=b.dataset.filter;$$('.tab').forEach(t=>t.classList.toggle('active',t===b));renderLibrary()});$('search').oninput=renderLibrary;$('sort').onchange=$('folderFilter').onchange=renderLibrary;
$('tracks').onclick=async e=>{let b=e.target.closest('button[data-lib]');if(!b)return;let t=trackBy(b.dataset.id);if(!t)return;switch(b.dataset.lib){case 'fav':t.favorite=!t.favorite;await updateTrack(t);break;case 'load0':case 'load1':loadDeck(+b.dataset.lib.slice(-1),t);break;case 'queue':queue.push({trackId:t.id});renderQueue();toast('Agregada al setlist');break;case 'edit':editTrack(t);break}};
$('queueitems').onclick=e=>{let b=e.target.closest('button[data-q]');if(!b)return;let i=+b.dataset.n,a=b.dataset.q;if(a==='del')queue.splice(i,1);if(a==='up'&&i>0)[queue[i],queue[i-1]]=[queue[i-1],queue[i]];if(a==='down'&&i<queue.length-1)[queue[i],queue[i+1]]=[queue[i+1],queue[i]];renderQueue()};
$('qclear').onclick=()=>{if(queue.length&&confirm('¿Vaciar el setlist?')){queue=[];renderQueue()}};$('qnext').onclick=()=>{let preferred=!isPlaying(decks[0])?0:!isPlaying(decks[1])?1:1;nextTrack(preferred)};$('autonext').onchange=save;
$$('[data-action]').forEach(b=>b.onclick=()=>handleAction(b.dataset.action,+b.dataset.i));for(let d of decks){let i=d.i;d.el.addEventListener('play',()=>setDeckState(d));d.el.addEventListener('pause',()=>setDeckState(d));d.el.addEventListener('ended',()=>{setDeckState(d);if($('autonext').checked&&queue.length)nextTrack(i,true)});d.el.addEventListener('error',()=>{if(d.track&&d.track.type!=='youtube')toast('No se puede abrir '+d.track.filename)});d.el.addEventListener('loadedmetadata',()=>{if(d.track&&d.track.type!=='youtube'&&Number.isFinite(d.el.duration)&&!d.track.duration){d.track.duration=d.el.duration;write(d.track).catch(()=>{});renderLibrary();renderQueue()}});$('seek'+i).oninput=e=>{if(d.track?.type==='youtube'){if(d.ytReady){try{d.yt.seekTo(d.yt.getDuration()*(+e.target.value/1000),true)}catch{}}return}if(Number.isFinite(d.el.duration)&&d.el.duration>0)d.el.currentTime=d.el.duration*(+e.target.value/1000)};$('wavewrap'+i).onclick=e=>{let r=e.currentTarget.getBoundingClientRect();if(Number.isFinite(d.el.duration)&&d.el.duration>0)d.el.currentTime=d.el.duration*clamp((e.clientX-r.left)/r.width,0,1)};$('lock'+i).onchange=$('loop'+i).onchange=()=>applyPitch(d)}
for(let id of ['volume0','volume1','crossfade','master','low','mid','high','limiter'])$(id).addEventListener('input',applyMixer);$('center').onclick=()=>{$('crossfade').value=50;applyMixer()};$('cutA').onclick=()=>{$('crossfade').value=0;applyMixer()};$('cutB').onclick=()=>{$('crossfade').value=100;applyMixer()};$('eqreset').onclick=()=>{for(let k of ['low','mid','high'])$(k).value=0;applyMixer()};$('panic').onclick=panic;$('stage').onclick=openStage;$('fullscreen').onclick=()=>{if(decks.some(isYT)){openLyrics(preferredYT());return}if(document.fullscreenElement)document.exitFullscreen();else if(document.documentElement.requestFullscreen)document.documentElement.requestFullscreen().catch(()=>toast('Pantalla completa no disponible aquí.'));else toast('Usa la vista de pantalla completa de tu dispositivo.')};
$('settings').onclick=()=>{$('settingsDialog').showModal();populateOutputs()};$('refreshOutputs').onclick=populateOutputs;$('outputs').onchange=async()=>{if(!await ensureAudio())return;if(!audioCtx.setSinkId){toast('Selecciona la interfaz en los ajustes de sonido de macOS.');return}try{await audioCtx.setSinkId($('outputs').value);toast('Salida de audio actualizada')}catch{toast('No se pudo cambiar la salida')}};$('export').onclick=exportQueue;
$('editclose').onclick=()=>$('editDialog').close();$('editForm').onsubmit=async e=>{e.preventDefault();let t=trackBy(activeEdit);if(!t)return;t.title=$('editTitle').value.trim()||t.title;t.artist=$('editArtist').value.trim();t.key=$('editKey').value.trim();t.bpm=$('editBpm').value;t.notes=$('editNotes').value;if(t.type==='youtube'){t.customTitle=true;t.customArtist=true}await updateTrack(t);$('editDialog').close();toast('Pista actualizada')};$('deleteTrack').onclick=async()=>{let t=trackBy(activeEdit);if(!t||!confirm('¿Eliminar esta pista del repertorio local? El archivo original no se modifica.'))return;try{await removeDb(t.id)}catch{toast('No se pudo eliminar el archivo guardado');return}decks.forEach(d=>{if(d.track?.id===t.id)clearDeck(d)});tracks=tracks.filter(x=>x.id!==t.id);queue=queue.filter(q=>q.trackId!==t.id);renderLibrary();renderQueue();updateStorage();$('editDialog').close();toast('Pista eliminada')};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&lyricsDeck!==null){e.preventDefault();closeLyrics();return}if(e.target.closest('input,textarea,select,button')||$$('dialog[open]').length)return;if(e.code==='Space'){e.preventDefault();playDeck(e.shiftKey?1:0)}else if(e.key==='Escape'){if(lyricsDeck!==null)closeLyrics();else panic()}});
$('soundcheck').onclick=async()=>{const rate=22050,seconds=8,n=rate*seconds,b=new ArrayBuffer(44+n*2),v=new DataView(b),str=(o,x)=>{for(let i=0;i<x.length;i++)v.setUint8(o+i,x.charCodeAt(i))};str(0,'RIFF');v.setUint32(4,b.byteLength-8,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,n*2,true);for(let i=0;i<n;i++){let t=i/rate,fade=Math.min(1,t*10,(seconds-t)*10),sample=Math.sin(2*Math.PI*440*t)*.10*fade;v.setInt16(44+i*2,Math.round(sample*32767),true)}$('settingsDialog').close();await importFiles([new File([b],'Above Stage - Señal de prueba 440 Hz.wav',{type:'audio/wav',lastModified:1})])};
function clock(){$('clock').textContent=new Intl.DateTimeFormat('es-MX',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date())}clock();setInterval(clock,1000);
async function start(){try{db=await dbOpen();tracks=await getAll();await expireMetadata()}catch(e){toast('El almacenamiento local no está disponible. Las pistas durarán esta sesión.')}const savedIds=[...(state.deckIds||[])],pref=state.deckPrefs||[],savedSettings=state.settings||{};queue=(state.queue||[]).filter(id=>trackBy(id)).map(trackId=>({trackId}));$('autonext').checked=!!state.autonext;for(let id of ['crossfade','master','low','mid','high']){let key=id==='crossfade'?'cross':id;if(savedSettings[key]!=null)$(id).value=savedSettings[key]}$('limiter').checked=savedSettings.limiter!==false;for(let d of decks){let p=pref[d.i]||{};d.pitch=Number(p.pitch)||0;d.tempo=Number(p.tempo)||100;$('volume'+d.i).value=p.vol??85;$('lock'+d.i).checked=p.lock!==false;$('loop'+d.i).checked=!!p.loop;if(savedIds[d.i]&&trackBy(savedIds[d.i]))await loadDeck(d.i,trackBy(savedIds[d.i]),true);applyPitch(d)}renderLibrary();renderQueue();renderSavedSets();applyMixer();updateStorage();if(tracks.length)currentStatus('SESIÓN LISTA');requestAnimationFrame(tick);}
// YouTube source: official iframe only. No downloading or audio extraction.
const ytSearchResults=new Map();
let targetSearchDeck=null;
const deckLetter=d=>d.i?'B':'A';
function clearYTStart(d){clearTimeout(d.ytStartTimer);d.ytStartTimer=0}
function ytHint(d,text){$('ytwarning'+d.i).textContent=text}
function defaultYTHint(d){
 return appleMobile?'Inicia con ▶ del video si la consola no lo permite. La mezcla simultánea está sujeta a las restricciones de iPadOS.':'Pulsa reproducir en el video si el navegador lo solicita. Tono, EQ y medidores solo para archivos locales.';
}
function focusYT(d,reason){
 ytHint(d,reason);toast(reason);
 const frame=$('ytplayer'+d.i);
 if(frame){const rect=frame.getBoundingClientRect();if(rect.top<0||rect.bottom>innerHeight)frame.scrollIntoView({block:'center',behavior:'smooth'})}
}
// Use only documented YouTube player methods. The fader never starts or pauses a deck.
let ytGestureAt=0;
// Register touch-driven volume changes before applyMixer runs.
for(const id of ['crossfade','volume0','volume1','master']){
 $(id).addEventListener('input',()=>{ytGestureAt=Date.now()},{capture:true});
}
function ytCrossAudible(i,x){
 // Guard the last tick on iPad, without pausing either player.
 if(isPad)return i===0?x<0.99:x>0.01;
 return i===0?x<1:x>0;
}
function applyYTGain(d,volume){
 if(!d.ytReady||!isYT(d))return;
 const guarded=isPad&&!ytCrossAudible(d.i,phase);
 const value=guarded?0:Math.max(0,Math.min(100,Math.round(volume)));
 try{if(d.ytVolumeTarget!==value){if(!(appleMobile && d.ytMuteApplied && value>0))d.yt.setVolume(value);d.ytVolumeTarget=value}}catch{/* The native player may reject a volume request. */}
 if(!appleMobile)return;
 const x=+$('crossfade').value/100;
 d.ytWantMute=!(ytCrossAudible(d.i,phase??x)&&d.vol>0&&+$('master').value>0);
 syncYTMute(d);
 if(isPad){
  clearTimeout(d.volumeCheck);
  const player=d.yt;
  const check=(retry)=>{
   if(d.yt!==player||!d.ytReady||d.ytVolumeTarget!==value)return;
   try{
    if(d.ytWantMute){
     if(!player.isMuted()){player.setVolume(0);player.mute()}
    }else if(player.getVolume()!==value){
     player.setVolume(value);
     if(!retry)ytHint(d,'YouTube no confirmó el volumen solicitado en '+deckLetter(d)+'.');
    }else return;
    if(retry)d.volumeCheck=setTimeout(()=>check(false),300);
   }catch{}
  };
  d.volumeCheck=setTimeout(()=>check(true),160);
 }
}
function softEntry(d){
 d.yt.setVolume(isPad?d.ytVolumeTarget:0);
 d.yt.unMute();
 d.yt.setVolume(d.ytVolumeTarget);
}
function syncYTMute(d){
 if(!d.ytReady||!isYT(d)||d.ytWantMute==null||d.ytMuteApplied===d.ytWantMute)return;
 if(d.ytMuteApplied===undefined&&!d.ytWantMute){d.ytMuteApplied=false;return}
 const recent=Date.now()-ytGestureAt<1500;
 if(!d.ytWantMute&&!recent){d.ytMutePending=true;return}
 const want=d.ytWantMute;
 const player=d.yt;
 const revision=d.muteRevision=(d.muteRevision||0)+1;
 const current=()=>d.ytReady&&d.yt===player&&d.muteRevision===revision&&d.ytWantMute===want;
 if(isPad&&want){
  for(const ms of [90,260])setTimeout(()=>{
   if(!current())return;
   try{
    if(!player.isMuted()||player.getVolume()!==0){
     player.setVolume(0);
     player.mute();
     d.ytMuteApplied=true;
    }
   }catch{}
  },ms);
 }
 try{
  if(want){d.yt.mute()}else softEntry(d);
  d.ytMuteApplied=want;d.ytMutePending=false;
  setTimeout(()=>{try{if(current()&&d.ytMuteApplied===want&&d.yt.isMuted()!==want){d.ytMuteApplied=null;ytHint(d,'iPadOS no permitió cambiar el sonido de '+deckLetter(d)+'. Toca el crossfader o el botón A/B para reintentar.');toast('iPadOS no cambió el sonido de '+deckLetter(d))}}catch{}setDeckState(d)},500);
 }catch{}
 setDeckState(d);
}
function flushYTMute(){for(const d of decks)if(isYT(d))syncYTMute(d)}
for(const ev of ['pointerup','touchend','click','keydown'])document.addEventListener(ev,()=>{ytGestureAt=Date.now();flushYTMute()},{capture:true,passive:true});
function observeYTState(d,next){
 const prev=d.ytState, now=Date.now(),other=decks[1-d.i];
 d.ytState=next;

 if(next===1){
  if(isPad&&d.ytWantMute){d.ytMuteApplied=null;d.ytVolumeTarget=null;applyYTGain(d,0)}
  clearYTStart(d);d.ytLastStart=now;d.ytEnded=false;
  ytHint(d,appleMobile?'Reproduciendo. Puedes preparar el otro Deck sin cerrar este video.':defaultYTHint(d));
  if(appleMobile&&isYT(other)&&other.ytLastPause&&now-other.ytLastPause<2500&&now-other.ytManualPause>2500){
   ytHint(other,'La otra pista se inició y el dispositivo pausó esta. Tu posición se conserva; toca ▶ para continuar.');
  }
 }else if(next===2&&prev===1){
  clearYTStart(d);d.ytLastPause=now;
  if(appleMobile&&isYT(other)&&isPlaying(other)&&now-other.ytLastStart<2500&&now-d.ytManualPause>2500){
   ytHint(d,'El dispositivo pausó esta pista al iniciar la otra. Tu posición se conserva; toca ▶ para continuar.');
  }else ytHint(d,defaultYTHint(d));
 }else if(next===0){clearYTStart(d)}
 setDeckState(d);updateMixerYT();
}
const POLICY_VERSION='2026-12-19';
let ytPrivacy='off',pendingSearch=false,sharedAvailable=false,sharedSetup=false,searchAbort=null;try{const m=localStorage.getItem('above-stage-youtube-privacy');if((m==='enhanced'||m==='standard')&&localStorage.getItem('above-stage-policy-version')===POLICY_VERSION)ytPrivacy=m}catch{}
const apiRoot="";
const ytAllowed=()=>ytPrivacy!=='off';
let preferOwnKey=false;try{preferOwnKey=localStorage.getItem('above-stage-youtube-prefer-own')==='1'}catch{};
let ytKey='', ytApiPromise=null, ytRequest=0, ytSearchBusy=false, lyricsDeck=null;try{ytKey=localStorage.getItem('above-stage-youtube-browser-key')||''}catch{}
const isYT=d=>d.track?.type==='youtube';
function preferredYT(){const active=decks.find(d=>isYT(d)&&isPlaying(d));if(active)return active.i;return decks.find(isYT)?.i??0}
function openLyrics(i){const d=decks[i];if(isYT(d)&&!ytAllowed()){openPrivacy();return}if(!isYT(d)){toast('Carga un video de YouTube para ver la letra.');return}if(lyricsDeck!==null&&lyricsDeck!==i)closeLyrics();const panel=$('ytdeck'+i),btn=$('ytexpand'+i);lyricsDeck=i;panel.classList.add('lyrics-expanded');document.body.classList.add('lyrics-open');btn.querySelector('span:last-child').textContent='Volver a consola';btn.setAttribute('aria-label','Volver a consola');btn.focus({preventScroll:true});}
function closeLyrics(){if(lyricsDeck===null)return;const i=lyricsDeck,btn=$('ytexpand'+i);$('ytdeck'+i).classList.remove('lyrics-expanded');document.body.classList.remove('lyrics-open');btn.querySelector('span:last-child').textContent='Pantalla grande';btn.setAttribute('aria-label','Ampliar pantalla de letra');lyricsDeck=null;btn.focus({preventScroll:true});}
for(let d of decks)$('ytexpand'+d.i).onclick=()=>lyricsDeck===d.i?closeLyrics():openLyrics(d.i);
function openYTSearch(config=false,deck=null){targetSearchDeck=deck;$('ytSearchHeading').textContent=deck===null?'Encuentra tu pista':'Buscar pista para '+(deck===0?'A':'B');$('youtubeDialog').dataset.target=deck===null?'':deck===0?'A':'B';const panel=$('youtubeDialog');panel.classList.remove('hidden');$('youtube').setAttribute('aria-expanded','true');if(config){$('ytApiDetails').open=true;$('ytApiDetails').scrollIntoView({behavior:'smooth',block:'center'})}else{panel.scrollIntoView({behavior:'smooth',block:'start'})}}
function closeYTSearch(){$('youtubeDialog').classList.add('hidden');$('youtube').setAttribute('aria-expanded','false')}
function isPlaying(d){return isYT(d)?d.ytState===1:!!d.track&&!d.el.paused&&!d.el.ended}
function parseYT(raw){raw=String(raw||'').trim();if(/^[A-Za-z0-9_-]{11}$/.test(raw))return raw;try{const u=new URL(raw),host=u.hostname.toLowerCase().replace(/^www\./,'');let id;if(host==='youtu.be')id=u.pathname.split('/')[1];else if(['youtube.com','m.youtube.com','music.youtube.com','youtube-nocookie.com'].includes(host)){id=u.searchParams.get('v')||(/^(?:\/embed\/|\/shorts\/|\/live\/)/.test(u.pathname)?u.pathname.split('/')[2]:null)}return /^[A-Za-z0-9_-]{11}$/.test(id||'')?id:null}catch{return null}}
function ytSearchText(){const q=$('ytquery').value.trim();return q&&$('ytkaraoke').checked&&!/karaoke/i.test(q)?q+' karaoke':q}
function updateYTSearchLink(){/* Search stays in Above Stage. */}
function loadYTApi(){if(!ytAllowed())return Promise.reject(Error('YouTube no autorizado'));if(window.YT?.Player)return Promise.resolve(window.YT);if(ytApiPromise)return ytApiPromise;ytApiPromise=new Promise((resolve,reject)=>{let finished=false;const finish=(ok)=>{if(finished)return;finished=true;clearTimeout(timer);if(ok)resolve(window.YT);else{ytApiPromise=null;reject(Error('No se pudo conectar con el reproductor de YouTube.'))}};window.onYouTubeIframeAPIReady=()=>finish(true);const script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';script.async=true;script.onerror=()=>{script.remove();finish(false)};const timer=setTimeout(()=>finish(!!window.YT?.Player),15000);document.head.append(script)});return ytApiPromise}
function ytToggleUI(d,on){const i=d.i, deck=document.querySelector('[data-deck="'+i+'"]');deck.classList.toggle('yt-active',on);$('ytdeck'+i).classList.toggle('hidden',!on);for(const a of ['pitch-','pitch+','tempo-','tempo+','reset']){let b=document.querySelector('[data-action="'+a+'"][data-i="'+i+'"]');b.disabled=on}$('lock'+i).disabled=on;$('seek'+i).disabled=on&&!d.ytReady;if(!on){$('pitch'+i).textContent=(d.pitch>0?'+':'')+d.pitch;$('tempo'+i).textContent=d.tempo+'%'}updateMixerYT()}
function updateMixerYT(){
 let note=$('ytMixerNote');if(!note){note=document.createElement('div');note.id='ytMixerNote';note.className='mixer-online hidden';note.setAttribute('role','status');document.querySelector('.mixer').append(note)}
 const count=decks.filter(isYT).length;note.classList.toggle('hidden',!count);
 const playing=decks.filter(d=>isYT(d)&&isPlaying(d)).length;
 note.textContent=appleMobile?((count===2?'YouTube: '+playing+'/2 reproduciendo. ':'YouTube: ')+'Mezcla táctil · El volumen gradual depende del reproductor de YouTube.'):'YouTube: volumen y crossfader según el navegador. EQ, limitador y medidores solo para audio local.';
}
function destroyYT(d){d.loadToken++;clearYTStart(d);d.ytLastStart=d.ytLastPause=d.ytManualPause=0;d.ytVolumeTarget=null;d.ytMixerMuted=false;d.ytMuteApplied=undefined;d.ytMutePending=false;d.ytWantMute=null;if(lyricsDeck===d.i)closeLyrics();d.ytReady=false;d.ytState=-1;d.ytEnded=false;try{d.yt?.destroy()}catch{}d.yt=null;$('ytplayer'+d.i).replaceChildren();ytToggleUI(d,false)}
function loadYTDeck(d,t,restoring=false){if(!parseYT(t?.videoId))return false;destroyYT(d);if(d.url||d.el.hasAttribute('src')){d.el.pause();if(d.url)URL.revokeObjectURL(d.url);d.url=null;d.el.removeAttribute('src');d.el.load()}d.stopped=false;d.track=t;d.peaks=null;d.loadToken++;const token=d.loadToken,i=d.i;d.pitch=0;d.tempo=100;if(!restoring)$('loop'+i).checked=false;
renderTrackLabel(i,t);$('keytag'+i).textContent='STREAMING';$('bpmtag'+i).textContent='ONLINE';$('cover'+i).classList.remove('video');$('duration'+i).textContent=fmt(t.duration);$('elapsed'+i).textContent='0:00';$('seek'+i).value=0;$('pitch'+i).textContent='—';$('tempo'+i).textContent='—';ytHint(d,defaultYTHint(d));$('ytwatch'+i).href='https://www.youtube.com/watch?v='+t.videoId;
if(!ytAllowed()){const placeholder=document.createElement('div');placeholder.className='yt-consent-placeholder';const label=document.createElement('strong');label.textContent='YouTube desactivado';const msg=document.createElement('p');msg.textContent='Autoriza el reproductor para cargar este video.';const button=document.createElement('button');button.type='button';button.className='btn primary';button.textContent='Permitir YouTube';button.onclick=()=>openPrivacy();placeholder.append(label,msg,button);$('ytplayer'+i).replaceChildren(placeholder);ytToggleUI(d,true);setDeckState(d);save();if(!restoring)openPrivacy();return true}
const iframe=document.createElement('iframe');iframe.id='yt-frame-'+i+'-'+token;iframe.title='Reproductor YouTube '+(i?'B':'A');iframe.src=(ytPrivacy==='enhanced'?'https://www.youtube-nocookie.com/embed/':'https://www.youtube.com/embed/')+t.videoId+'?enablejsapi=1&playsinline=1&autoplay=0&controls=1&origin='+encodeURIComponent(location.origin);iframe.allow='autoplay; encrypted-media; fullscreen; web-share';iframe.allowFullscreen=true;iframe.referrerPolicy='strict-origin-when-cross-origin';$('ytplayer'+i).replaceChildren(iframe);ytToggleUI(d,true);setDeckState(d);save();
loadYTApi().then(YT=>{if(token!==d.loadToken||!isYT(d)||!ytAllowed())return;d.yt=new YT.Player(iframe,{events:{onReady:e=>{if(token!==d.loadToken)return;d.ytReady=true;$('seek'+i).disabled=false;applyMixer();tickYT(d);readYtMeta(d)},onStateChange:e=>{if(token!==d.loadToken)return;observeYTState(d,e.data);if(e.data===1||e.data===5){tickYT(d);if(!t.duration)readYtMeta(d)}if(e.data===0){if($('loop'+i).checked){if(isPlaying(decks[1-i])){ytHint(d,'Loop listo. Toca ▶ para repetir sin iniciar otro video automáticamente.')}else{try{d.yt.seekTo(0,true);d.yt.playVideo()}catch{}}}else if(!d.ytEnded&&$('autonext').checked&&queue.length){d.ytEnded=true;nextTrack(i,true)}}else if(e.data===1)d.ytEnded=false},onError:e=>{if(token!==d.loadToken)return;clearYTStart(d);d.ytState=-1;setDeckState(d);const msg=([101,150].includes(e.data))?'Este video no permite reproducción integrada. Abre otro karaoke o usa el enlace de YouTube.':e.data===100?'Este video no está disponible.':'YouTube no pudo reproducir esta pista. Comprueba internet o abre el video en YouTube.';$('ytwarning'+i).textContent=msg;toast(msg)},onAutoplayBlocked:()=>{if(token===d.loadToken){clearYTStart(d);focusYT(d,'Toca ▶ directamente dentro del video '+deckLetter(d)+'. El navegador bloqueó el inicio desde la consola.')}}}})}).catch(()=>{if(token===d.loadToken)$('ytwarning'+i).textContent='Control externo no conectado. Intenta iniciar desde el reproductor o abrir en YouTube.'});
if(!restoring)toast('YouTube cargado en '+(i?'B':'A'));return true}
async function expireMetadata(){const limit=Date.now()-30*86400000;for(const t of tracks.filter(x=>x.type==='youtube')){if((t.metaAt||t.created||0)<limit){if(!t.customTitle)t.title='YouTube · '+t.videoId;if(!t.customArtist)t.artist='YouTube';t.duration=0;t.metaAt=Date.now();try{await write(t)}catch{}}}}
function readYtMeta(d){if(!d.ytReady||!d.track)return;try{const t=d.track,dur=d.yt.getDuration(),info=d.yt.getVideoData?.();if(!(Number.isFinite(dur)&&dur>0))return;if(t.duration===dur&&t.metaAt&&Date.now()-t.metaAt<86400000)return;t.duration=dur;t.metaAt=Date.now();if(info?.title&&!t.customTitle)t.title=String(info.title);if(info?.author&&!t.customArtist)t.artist=String(info.author);renderTrackLabel(d.i,t);write(t).catch(()=>{});renderLibrary();renderQueue()}catch{}}
function tickYT(d){if(!d.ytReady)return;try{let t=d.yt.getCurrentTime(),dur=d.yt.getDuration();$('elapsed'+d.i).textContent=fmt(t);$('duration'+d.i).textContent=fmt(dur||d.track.duration);if(dur>0)$('seek'+d.i).value=t/dur*1000;if(dur>0&&!d.track.duration)readYtMeta(d)}catch{}}
function playYT(d){
 if(!ytAllowed()){openPrivacy();return}
 if(!d.ytReady){focusYT(d,'Toca ▶ directamente dentro del video '+deckLetter(d)+'.');return}
 clearYTStart(d);
 try{
  if(d.ytState===1||d.ytState===3){d.ytManualPause=Date.now();d.yt.pauseVideo();return}
  // Attempt only the selected deck in the direct user interaction. Do not start or restart the other deck.
  if(d.ytState===0)d.yt.seekTo(0,true);
  d.yt.playVideo();
  const token=d.loadToken;
  d.ytStartTimer=setTimeout(()=>{if(token!==d.loadToken)return;d.ytStartTimer=0;if(d.ytState!==1&&d.ytState!==3)focusYT(d,'Toca ▶ directamente dentro del video '+deckLetter(d)+' para dar permiso de reproducción.');},2200);
 }catch{focusYT(d,'Toca ▶ directamente dentro del video '+deckLetter(d)+'.')}
}
function decodeYT(text){const el=document.createElement('textarea');el.innerHTML=String(text||'');return el.value}
async function addYTTrack(data,action){const id=data.id;if(!id)return;let t=tracks.find(x=>x.type==='youtube'&&x.videoId===id);if(!t){t={id:crypto.randomUUID?crypto.randomUUID():Date.now()+'-'+Math.random(),title:data.title||'YouTube · '+id,artist:data.artist||'YouTube',filename:'https://www.youtube.com/watch?v='+id,type:'youtube',videoId:id,size:0,created:Date.now(),metaAt:Date.now(),customTitle:!!data.customTitle,customArtist:false,key:'',bpm:'',notes:'',favorite:false,duration:0};try{await write(t)}catch{toast('El enlace queda guardado solo en esta sesión.')}tracks.push(t);renderLibrary();}if(action==='A'||action==='B'){const ok=await loadDeck(action==='A'?0:1,t);if(ok){closeYTSearch();const deck=document.querySelector('[data-deck="'+(action==='A'?0:1)+'"]');deck?.scrollIntoView({behavior:'smooth',block:'center'});}}else if(action==='queue'){queue.push({trackId:t.id});renderQueue();toast('Agregada al setlist')}else{toast('Enlace guardado en repertorio')}updateStorage()}
function addYTLink(action){let id=parseYT($('ytlink').value);if(!id){toast('Pega un enlace válido de un video de YouTube.');$('ytlink').focus();return}addYTTrack({id,title:$('yttitle').value.trim(),customTitle:!!$('yttitle').value.trim()},action)}
function renderYTResults(items){$('ytresults').replaceChildren();ytSearchResults.clear();for(const item of items){const id=item.id;if(!parseYT(id))continue;const row=document.createElement('article');row.className='yt-result';const image=document.createElement('img');if(ytAllowed()){image.src='https://i.ytimg.com/vi/'+id+'/mqdefault.jpg';image.referrerPolicy='strict-origin-when-cross-origin'}image.alt='';image.loading='lazy';const info=document.createElement('div'),h=document.createElement('h3'),sub=document.createElement('p'),btns=document.createElement('div');h.textContent=item.title||'Video de YouTube';sub.textContent=(item.artist||'YouTube')+(item.saved?' · Guardado':'');btns.className='yt-result-buttons';for(const [action,label,css] of [['A','Abrir A','a'],['B','Abrir B','b'],['letters','Letra grande','q'],['queue','+ Setlist','q'],['save','Guardar','q']]){let btn=document.createElement('button');btn.className='rowaction '+css;btn.textContent=label;btn.dataset.source=id;btn.dataset.ytaction=action;btns.append(btn)}info.append(h,sub,btns);row.append(image,info);$('ytresults').append(row);ytSearchResults.set(id,item)}}
function savedYTResults(q){let needle=q.toLocaleLowerCase('es').trim();return tracks.filter(t=>t.type==='youtube'&&(!needle||[t.title,t.artist,t.filename].join(' ').toLocaleLowerCase('es').includes(needle))).map(t=>({id:t.videoId,title:t.title,artist:t.artist,saved:true}))}

async function checkShared(){
  if(!apiRoot){sharedAvailable=false;sharedSetup=false;$('sharedAdminLink').classList.add('hidden');refreshPrivacyUI();return}
  try{const r=await fetch(apiRoot+'/api/status',{cache:'no-store',credentials:apiRoot===location.origin?'same-origin':'omit'});if(!r.ok)throw Error();const data=await r.json();sharedAvailable=data.search===true;sharedSetup=data.setup===true&&location.origin===apiRoot;$('sharedAdminLink').classList.toggle('hidden',!sharedSetup);
  }catch{sharedAvailable=false;sharedSetup=false;$('sharedAdminLink').classList.add('hidden')}
  refreshPrivacyUI();
}
async function searchYT(){
 const raw=$('ytquery').value.trim(),q=ytSearchText();
 if(!raw){renderYTResults(savedYTResults(''));$('ytsearchstatus').textContent=ytSearchResults.size?'Tus enlaces de YouTube guardados.':'Escribe una canción o pega un enlace de YouTube.';return}
 const direct=parseYT(raw);if(direct){const saved=tracks.find(t=>t.videoId===direct&&t.type==='youtube');renderYTResults([{id:direct,title:saved?.title||'Video de YouTube',artist:saved?.artist||'YouTube',saved:!!saved}]);$('ytsearchstatus').textContent='Elige el reproductor o abre la letra grande.';return}
 if(!ytAllowed()){renderYTResults(savedYTResults(raw));$('ytsearchstatus').textContent='Permite YouTube para buscar en internet. Tus enlaces guardados siguen disponibles.';pendingSearch=true;openPrivacy();return}
 if(ytSearchBusy)return;ytSearchBusy=true;const request=++ytRequest;searchAbort=new AbortController();const timeout=setTimeout(()=>searchAbort?.abort(),18000);$('ytsearch').disabled=true;$('ytsearch').textContent='Buscando…';$('ytsearchstatus').textContent='Consultando YouTube…';renderYTResults([]);
 try{
  await checkShared();
  if(request!==ytRequest||!ytAllowed())return;
  if(!sharedAvailable&&!ytKey){renderYTResults(savedYTResults(raw));$('ytsearchstatus').textContent='La búsqueda compartida todavía no está disponible. Puedes pegar enlaces o usar una clave propia.';$('ytApiDetails').open=true;return}
  let r,items;const useShared=sharedAvailable&&!(preferOwnKey&&ytKey);
  if(useShared){
   r=await fetch(apiRoot+'/api/youtube/search',{method:'POST',credentials:apiRoot===location.origin?'same-origin':'omit',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({q:q.slice(0,150)}),signal:searchAbort.signal});
   const result=await r.json();
   if(!r.ok)throw Error(result.error||'No se pudo conectar con el buscador compartido.');
   items=result.items||[];
  }else{
   const u=new URL('https://www.googleapis.com/youtube/v3/search');u.search=new URLSearchParams({part:'snippet',q:q.slice(0,150),type:'video',videoEmbeddable:'true',videoSyndicated:'true',maxResults:'12',key:ytKey,relevanceLanguage:'es'}).toString();
   r=await fetch(u,{referrerPolicy:'strict-origin-when-cross-origin',cache:'no-store',credentials:'omit',signal:searchAbort.signal});
   if(!r.ok)throw Error('Revisa tu clave, la restricción de sitio o la cuota de YouTube.');
   const result=await r.json();items=(result.items||[]).map(item=>({id:item.id?.videoId,title:decodeYT(item.snippet?.title),artist:decodeYT(item.snippet?.channelTitle)}));
  }
  if(request!==ytRequest||!ytAllowed())return;
  renderYTResults(items.filter(x=>parseYT(x.id)).map(item=>({id:item.id,title:String(item.title||'Video de YouTube'),artist:String(item.artist||'YouTube')})));
  $('ytConnection').textContent=useShared?'Búsqueda compartida':'Búsqueda conectada';if(!useShared)$('ytkeyStatus').textContent='Conectada correctamente';
  $('ytsearchstatus').textContent=ytSearchResults.size?ytSearchResults.size+' resultados de YouTube. Selecciona A, B o Letra grande.':'No se encontraron videos. Prueba otros términos.';
 }catch(e){if(request===ytRequest){$('ytsearchstatus').textContent=e.name==='AbortError'?'La búsqueda tardó demasiado. Reintenta.':String(e.message||'No se pudo completar la búsqueda.');if(!sharedAvailable){$('ytConnection').textContent='Revisar clave';$('ytApiDetails').open=true}}}
 finally{clearTimeout(timeout);searchAbort=null;ytSearchBusy=false;$('ytsearch').disabled=false;$('ytsearch').textContent='Buscar'}
}
async function openYTResult(data,action){if(action!=='letters'){await addYTTrack(data,action);return}let i=decks.find(d=>!isPlaying(d))?.i??(preferredYT()===0?1:0);await addYTTrack(data,i===0?'A':'B');if(decks[i].track?.videoId===data.id)openLyrics(i)}
$$('[data-searchdeck]').forEach(btn=>btn.addEventListener('click',()=>{openYTSearch(false,Number(btn.dataset.searchdeck));if(matchMedia('(pointer:fine)').matches)$('ytquery').focus({preventScroll:true})}));
$('youtube').onclick=()=>{$('youtubeDialog').classList.contains('hidden')?openYTSearch():closeYTSearch()};$('ytclose').onclick=closeYTSearch;$('ytConfigure').onclick=()=>openYTSearch(true);$('ytSettings').onclick=()=>{$('settingsDialog').close();openYTSearch(true)};$('ytquery').oninput=updateYTSearchLink;$('ytkaraoke').onchange=updateYTSearchLink;$('ytsearch').onclick=searchYT;$('ytquery').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();searchYT()}};$('ytlink').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();addYTLink(targetSearchDeck===1?'B':'A')}};$('ytloadA').onclick=()=>addYTLink('A');$('ytloadB').onclick=()=>addYTLink('B');$('ytaddqueue').onclick=()=>addYTLink('queue');$('ytsave').onclick=()=>addYTLink('save');
if(ytKey){$('ytRemember').checked=true;$('ytConnection').textContent='Clave guardada';$('ytkeyStatus').textContent='Clave guardada en este dispositivo';$('ytsearchstatus').textContent='Escribe la canción para buscar dentro de Above Stage.';}
$('ytsetkey').onclick=()=>{const k=$('ytkey').value.trim();if(!k){toast('Introduce la clave restringida.');return}ytKey=k;preferOwnKey=true;$('ytkey').value='';try{if($('ytRemember').checked){localStorage.setItem('above-stage-youtube-browser-key',k);localStorage.setItem('above-stage-youtube-prefer-own','1')}else{localStorage.removeItem('above-stage-youtube-browser-key');localStorage.removeItem('above-stage-youtube-prefer-own')}}catch{}$('ytkeyStatus').textContent=$('ytRemember').checked?'Clave guardada en este dispositivo':'Configurada para esta sesión';$('ytConnection').textContent='Clave configurada';$('ytsearchstatus').textContent='Escribe o busca el nombre de una canción.';$('ytApiDetails').open=false;refreshPrivacyUI();toast('Clave configurada. Busca una pista para validarla.');if($('ytquery').value.trim())searchYT()};
$('ytRemember').onchange=()=>{try{if(!$('ytRemember').checked)localStorage.removeItem('above-stage-youtube-browser-key');else if(ytKey)localStorage.setItem('above-stage-youtube-browser-key',ytKey)}catch{}};
$('ytclearKey').onclick=()=>{ytKey='';preferOwnKey=false;searchAbort?.abort();try{localStorage.removeItem('above-stage-youtube-browser-key');localStorage.removeItem('above-stage-youtube-prefer-own')}catch{}$('ytkey').value='';$('ytRemember').checked=false;$('ytConnection').textContent='Búsqueda sin configurar';$('ytkeyStatus').textContent='No configurada';renderYTResults([]);$('ytsearchstatus').textContent=sharedAvailable?'Usando la búsqueda compartida.':'Pega enlaces de YouTube o habilita una clave.';ytRequest++;refreshPrivacyUI()};
$('ytPreferOwn').onchange=()=>{preferOwnKey=$('ytPreferOwn').checked;try{if($('ytRemember').checked)localStorage.setItem('above-stage-youtube-prefer-own',preferOwnKey?'1':'0');else localStorage.removeItem('above-stage-youtube-prefer-own')}catch{}refreshPrivacyUI()};
$('ytresults').onclick=e=>{const btn=e.target.closest('button[data-ytaction]');if(!btn)return;const item=ytSearchResults.get(btn.dataset.source);if(item)openYTResult(item,btn.dataset.ytaction)};
/* The official YouTube embed stays in the page when switching tools or enlarging lyrics.
   Do not enable YouTube background playback outside the visible application. */
document.addEventListener('visibilitychange',()=>{if(document.hidden){for(const d of decks.filter(isYT)){try{clearYTStart(d);d.ytManualPause=Date.now();if(d.ytReady)d.yt.pauseVideo()}catch{}}}});
/* Local media only: expose OS playback controls where supported. No guarantee of background execution. */
let lastLocalDeck=0;if('mediaSession' in navigator){for(const d of decks){d.el.addEventListener('play',()=>{if(isYT(d)||!d.track)return;lastLocalDeck=d.i;try{navigator.mediaSession.metadata=new MediaMetadata({title:d.track.title,artist:d.track.artist||'Above Stage',album:'Above Stage',artwork:[{src:'abme-appicon.png',sizes:'180x180',type:'image/png'}]});navigator.mediaSession.playbackState='playing'}catch{}});d.el.addEventListener('pause',()=>{if(lastLocalDeck===d.i){try{navigator.mediaSession.playbackState='paused'}catch{}}})}for(const [action,handler]of [['play',()=>{if(!isYT(decks[lastLocalDeck])&&decks[lastLocalDeck].el.paused)playDeck(lastLocalDeck)}],['pause',()=>{if(!isYT(decks[lastLocalDeck]))decks[lastLocalDeck].el.pause()}],['stop',()=>{if(!isYT(decks[lastLocalDeck]))stopDeck(lastLocalDeck)}],['seekto',e=>{let d=decks[lastLocalDeck];if(!isYT(d)&&Number.isFinite(e.seekTime))d.el.currentTime=e.seekTime}]]){try{navigator.mediaSession.setActionHandler(action,handler)}catch{}}}

function refreshPrivacyUI(){
 const allowed=ytAllowed();document.documentElement.dataset.youtube=ytPrivacy;
 $('ytConsentState').textContent=allowed?(ytPrivacy==='enhanced'?'YouTube · privacidad mejorada':'YouTube · reproductor estándar'):'YouTube desactivado hasta que lo autorices.';
 $('privacyChoiceStatus').textContent=allowed?'YouTube autorizado en este dispositivo.':'YouTube no autorizado.';
 $('privacyEnable').textContent=allowed?'Guardar preferencia':'Permitir YouTube';
 $('ytConnection').textContent=sharedAvailable&&!(preferOwnKey&&ytKey)?'Búsqueda compartida':ytKey?'Clave personal configurada':'Búsqueda online';$('ytPreferOwn').disabled=!ytKey;$('ytPreferOwn').checked=!!ytKey&&preferOwnKey;
 $('apiOrigin').textContent=location.origin+'/*';
}
function openPrivacy(){if($('settingsDialog').open)$('settingsDialog').close();document.querySelector('input[name=youtubePrivacy][value="'+(ytPrivacy==='standard'?'standard':'enhanced')+'"]').checked=true;refreshPrivacyUI();$('privacyAgreement').checked=ytAllowed();$('privacyEnable').disabled=!$('privacyAgreement').checked;if(!$('privacyDialog').open)$('privacyDialog').showModal()}
for(const id of ['footerPrivacy','settingsPrivacy','ytPrivacyOpen'])$(id).onclick=openPrivacy;
$('privacyAgreement').onchange=()=>{$('privacyEnable').disabled=!$('privacyAgreement').checked};
$('privacyClose').onclick=()=>$('privacyDialog').close();
$('privacyEnable').onclick=()=>{
 if(!$('privacyAgreement').checked)return;
 const val=document.querySelector('input[name=youtubePrivacy]:checked').value,previous=ytPrivacy;
 if(previous!=='off'&&previous!==val&&decks.some(d=>isYT(d)&&isPlaying(d))&&!confirm('Cambiar el modo de YouTube detendrá los videos activos. ¿Continuar?'))return;
 ytPrivacy=val;try{localStorage.setItem('above-stage-youtube-privacy',val);localStorage.setItem('above-stage-policy-version',POLICY_VERSION)}catch{}
 refreshPrivacyUI();$('privacyDialog').close();
 if(previous!==val){for(const d of decks.filter(isYT))loadYTDeck(d,d.track,true);renderYTResults([...ytSearchResults.values()]);}
 if(pendingSearch){pendingSearch=false;searchYT()}else checkShared();
};
$('privacyDisable').onclick=()=>{
 const previous=ytPrivacy;pendingSearch=false;
 if(previous!=='off'&&!confirm('Desactivar YouTube cerrará sus reproductores y reiniciará la consola. Las pistas guardadas se conservan. ¿Continuar?'))return;
 ytPrivacy='off';try{localStorage.setItem('above-stage-youtube-privacy','off');localStorage.removeItem('above-stage-policy-version')}catch{}
 searchAbort?.abort();ytRequest++;refreshPrivacyUI();$('privacyDialog').close();
 if(previous!=='off'){save();location.reload()}
};
$('privacyDelete').onclick=async()=>{
 if(!confirm('Se borrarán todas las pistas, setlists, claves y ajustes de Above Stage de este dispositivo. Los archivos originales no se eliminan. ¿Continuar?'))return;
 if(!confirm('Confirma que deseas eliminar los datos locales. Esta acción no se puede deshacer.'))return;
 searchAbort?.abort();ytRequest++;
 try{if(db)await new Promise((resolve,reject)=>{const tr=db.transaction('tracks','readwrite');tr.objectStore('tracks').clear();tr.oncomplete=resolve;tr.onerror=reject;tr.onabort=reject});for(const d of decks){try{d.el.pause();destroyYT(d)}catch{}}stageWindow?.close();
 for(const k of ['above-stage-session','ipad-test-session','above-stage-youtube-browser-key','above-stage-youtube-privacy','above-stage-policy-version','above-stage-youtube-prefer-own','above-stage-theme','above-stage-keep-screen-awake'])localStorage.removeItem(k);
 if('caches'in window){for(const key of await caches.keys())if(key.startsWith('above-stage-'))await caches.delete(key)}
 location.reload();
 }catch{toast('No se pudieron borrar todos los datos. Intenta borrar el almacenamiento del sitio desde tu navegador.')}
};
const dockButtons=$$('[data-jump]');
function activateDock(id){for(const button of dockButtons){const active=button.dataset.jump===id;button.classList.toggle('active',active);if(active)button.setAttribute('aria-current','location');else button.removeAttribute('aria-current')}}
dockButtons.forEach(btn=>btn.onclick=()=>{activateDock(btn.dataset.jump);$(btn.dataset.jump)?.scrollIntoView({behavior:'smooth',block:'start'})});
activateDock('deckA');let dockFrame=0;window.addEventListener('scroll',()=>{if(dockFrame)return;dockFrame=requestAnimationFrame(()=>{dockFrame=0;if(innerWidth>950)return;const position=innerHeight*.30;let best=null,dist=Infinity;for(const btn of dockButtons){const rect=$(btn.dataset.jump)?.getBoundingClientRect();if(!rect)continue;const delta=rect.top<=position&&rect.bottom>=position?0:Math.min(Math.abs(rect.top-position),Math.abs(rect.bottom-position));if(delta<dist){dist=delta;best=btn.dataset.jump}}if(best)activateDock(best)})},{passive:true});
refreshPrivacyUI();
checkShared();
start();
if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});


// Theme preference is independent of saved tracks and the YouTube API key.
function updateTheme(theme, persist=false) {
  const light=theme==='light';document.documentElement.dataset.theme=light?'light':'dark';
  const btn=$('theme-toggle');btn.setAttribute('aria-pressed',String(light));btn.setAttribute('aria-label',light?'Cambiar a modo oscuro':'Cambiar a modo claro');btn.title=light?'Modo oscuro':'Modo claro';
  document.querySelector('meta[name=theme-color]').content=light?'#f6f7fb':'#050416';
  if(persist)try{localStorage.setItem('above-stage-theme',light?'light':'dark')}catch{}
}
updateTheme(document.documentElement.dataset.theme);
$('theme-toggle').addEventListener('click',()=>updateTheme(document.documentElement.dataset.theme==='light'?'dark':'light',true));

if(isPad){
// Track the finger even if it leaves the narrow range control.
const bar=$('crossfade');bar.style.touchAction='none';
let finger=null;
function follow(e){
 if(e.pointerId!==finger)return;
 const r=bar.getBoundingClientRect();
 const value=Math.max(0,Math.min(100,Math.round(100*(e.clientX-r.left-8)/Math.max(1,r.width-16))));
 if(value!==+bar.value){
  bar.value=value;
  bar.dispatchEvent(new Event('input',{bubbles:true}));
 }
}
bar.addEventListener('pointerdown',e=>{
 if(e.pointerType!=='touch'||finger!==null)return;
 e.preventDefault();
 finger=e.pointerId;
 bar.setPointerCapture(finger);
 follow(e);
});
bar.addEventListener('pointermove',follow);
bar.addEventListener('pointerup',follow);
bar.addEventListener('lostpointercapture',e=>{if(e.pointerId===finger)finger=null});
}

function refreshAir(d,force=false){
 const playing=isPlaying(d), yt=isYT(d);
 if(playing)d.stopped=false;
 const live=playing&&d.vol>0&&+$('master').value>0&&mixGain(d.i)>0&&
  (yt?d.ytReady&&d.ytVolumeTarget>0&&!d.ytMuteApplied&&!d.ytWantMute:!d.el.muted&&d.el.readyState>=2&&audioCtx?.state==='running');
 const status=live?'AL AIRE':d.stopped?'PARADO':'ESPERA';
 if(!force&&d.airStatus===status)return;
 d.airStatus=status;
 const badge=$('air'+d.i),head=$('state'+d.i);
 badge.textContent=status;
 badge.classList.toggle('live',!!live);
 head.classList.toggle('air',!!playing);
 head.classList.toggle('live',!!live);
 if(playing||d.stopped)head.textContent=status;
}
for(const id of ['low','mid','high']){
 const input=$(id),dial=input.parentElement;
 let y,initial;
 dial.onpointerdown=e=>{
  e.preventDefault();dial.setPointerCapture(e.pointerId);
  y=e.clientY;initial=+input.value;
 };
 dial.onpointermove=e=>{
  if(!dial.hasPointerCapture(e.pointerId))return;
  const value=clamp(initial+Math.round((y-e.clientY)/5),-12,12);
  if(+input.value!==value){input.value=value;applyMixer()}
 };
 dial.ondblclick=()=>{input.value=0;applyMixer()};
}

$('playAll').onclick=()=>{
 if(!decks.some(d=>d.track))return toast('Carga una pista en A o B para reproducir.');
 for(const d of decks){
  if(!d.track||isPlaying(d)||(isYT(d)&&d.ytState===3))continue;
  playDeck(d.i);
 }
};

function renderTrackLabel(i,t){
 const normalize=s=>String(s||'').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
 const name=t.title||t.filename||'Sin título';
 const artist=t.artist?.trim()||'';
 const filename=(t.filename||'').replace(/\.[^.]+$/,'');
 const subtitle=artist||(t.type==='youtube'?'':filename);
 $('title'+i).textContent=name;
 $('artist'+i).textContent=normalize(subtitle)===normalize(name)?'':subtitle;
 $('ytlyricstitle'+i).textContent=name;
}
