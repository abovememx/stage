/* Above Stage – keep the visible console awake. Screen Wake Lock is not background playback. */
'use strict';
function createStageWakeLock({request,visible,notify,enabled=true}){
 let lock=null,pending=false,generation=0,status='idle';
 const publish=value=>{status=value;notify(value,enabled)};
 const release=sentinel=>{try{Promise.resolve(sentinel.release()).catch(()=>{})}catch{}};
 function suspend(){
  generation++;
  if(lock){const old=lock;lock=null;release(old)}
  publish(enabled?'hidden':'off');
 }
 async function acquire(){
  if(!enabled){publish('off');return}
  if(!visible()){publish('hidden');return}
  if(!request){publish('unsupported');return}
  if(lock&&!lock.released){publish('active');return}
  if(pending)return;
  const id=generation;pending=true;publish('requesting');
  try{
   const next=await request();
   if(id!==generation||!enabled||!visible()){release(next);return}
   if(next.released){publish('released');return}
   lock=next;
   next.addEventListener('release',()=>{if(lock!==next)return;lock=null;publish(!enabled?'off':visible()?'released':'hidden')},{once:true});
   publish('active');
  }catch{if(id===generation)publish(!enabled?'off':visible()?'blocked':'hidden')}
  finally{
   pending=false;
   if(id!==generation&&enabled&&visible())void acquire();
  }
 }
 function setEnabled(value){
  const next=Boolean(value);
  if(next===enabled){if(next)void acquire();return}
  enabled=next;
  if(enabled)void acquire();else suspend()
 }
 return {acquire,suspend,setEnabled,get status(){return status},get enabled(){return enabled}};
}

(function initStageWakeLock(){
 const button=document.getElementById('wake-status'),label=document.getElementById('wake-label'),toggle=document.getElementById('wake-enabled'),detail=document.getElementById('wake-detail'),retry=document.getElementById('wake-retry'),settings=document.getElementById('settingsDialog');
 if(!button||!label||!toggle||!detail||!retry||!settings)return;
 const key='above-stage-keep-screen-awake';
 let enabled=true;try{enabled=localStorage.getItem(key)!=='0'}catch{}
 const canRequest=typeof navigator.wakeLock?.request==='function';
 const fallback='Si el iPad no lo permite, ve a Ajustes › Pantalla y brillo › Bloqueo automático › Nunca, durante tu show.';
 const content={
  idle:['Protección pendiente','Preparando la protección de la pantalla.'],
  requesting:['Activando pantalla…','Solicitando al navegador que mantenga encendida la pantalla.'],
  active:['Pantalla activa','Protección activa: la pantalla permanecerá encendida mientras Above Stage esté visible, salvo que el sistema retire el permiso.'],
  hidden:['Protección en pausa','Se reactivará al volver a la consola.'],
  off:['Reposo normal','El iPad puede bloquear la pantalla normalmente.'],
  released:['Protección en pausa','El sistema retiró la protección. Pulsa Reintentar. '+fallback],
  unsupported:['Sin protección','Este navegador o versión de iPadOS no admite el bloqueo de pantalla. '+fallback],
  blocked:['Sin protección','El navegador o el sistema no concedió el permiso. Pulsa Reintentar. '+fallback]
 };
 const controller=createStageWakeLock({
  request:canRequest?()=>navigator.wakeLock.request('screen'):null,
  visible:()=>document.visibilityState==='visible',
  enabled,
  notify(status,wanted){
   button.dataset.wake=status;label.textContent=content[status][0];button.title=content[status][1];detail.textContent=content[status][1];
   toggle.checked=wanted;retry.disabled=!wanted||['active','requesting','unsupported','hidden'].includes(status);
  }
 });
 button.addEventListener('click',()=>{if(!settings.open)settings.showModal()});
 toggle.addEventListener('change',()=>{try{localStorage.setItem(key,toggle.checked?'1':'0')}catch{}controller.setEnabled(toggle.checked)});
 retry.addEventListener('click',()=>void controller.acquire());
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void controller.acquire();else controller.suspend()});
 window.addEventListener('pagehide',()=>controller.suspend());
 window.addEventListener('pageshow',()=>void controller.acquire());
 // Some iPadOS versions only grant the lock following an interaction. Do not poll or fake playback.
 const firstInteraction=()=>{if(controller.enabled&&controller.status!=='active'&&controller.status!=='unsupported')void controller.acquire()};
 document.addEventListener('pointerup',firstInteraction,{once:true,passive:true});
 document.addEventListener('keydown',firstInteraction,{once:true});
 void controller.acquire();
})();
