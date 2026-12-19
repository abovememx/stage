// Two overlapping, Hann-windowed, variable delay read heads for live transposition.
class StagePitch extends AudioWorkletProcessor {
 static get parameterDescriptors(){return [{name:'semitones',defaultValue:0,minValue:-12,maxValue:12,automationRate:'k-rate'}]}
 constructor(){super();this.buffers=[new Float32Array(32768),new Float32Array(32768)];this.pos=0;this.phase=0;this.initialized=0;}
 process(inputs,outputs,parameters){
 const input=inputs[0],out=outputs[0];if(!input?.length)return true;
 const sem=parameters.semitones[0],ratio=Math.pow(2,sem/12),window=Math.round(sampleRate*0.075),mask=32767;
 for(let k=0;k<out[0].length;k++){
  this.phase=(this.phase+(1-ratio)/window+1)%1;
  const p1=this.phase,p2=(p1+0.5)%1,w1=0.5-0.5*Math.cos(2*Math.PI*p1),w2=1-w1;
  for(let ch=0;ch<out.length;ch++){
    const buf=this.buffers[ch%2],v=(input[ch]||input[0])[k]||0;buf[this.pos]=v;
    const read=p=>{const d=32+p*window;const at=this.pos-d;const j=Math.floor(at),f=at-j;return buf[j&mask]*(1-f)+buf[(j+1)&mask]*f};
    out[ch][k]=Math.abs(sem)<0.001?v:read(p1)*w1+read(p2)*w2;
  }
  this.pos=(this.pos+1)&mask;
 }return true;
 }
}
registerProcessor('stage-pitch',StagePitch);
