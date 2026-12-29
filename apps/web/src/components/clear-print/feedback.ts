let audio: AudioContext | undefined;
let source: AudioBufferSourceNode | undefined;

export function stopFeedback() {
  source?.stop();
  source = undefined;
}

export function playFeedback(impactMs?: number) {
  stopFeedback();
  if (typeof window.AudioContext !== "function") return;
  try {
    audio ??= new AudioContext();
    const context = audio;
    void context.resume().catch(() => undefined);
    const rate = context.sampleRate;
    const buffer = context.createBuffer(1, Math.ceil(rate * ((impactMs ?? 0) / 1000 + 0.38)), rate);
    const samples = buffer.getChannelData(0);
    function stroke(offset: number, duration: number, gain: number, stiffness: number, resonance: number) {
      let noise = 0;
      for (let sample = 0; sample < duration * rate; sample++) {
        const time = sample / rate;
        const progress = time / duration;
        noise += (Math.random() * 2 - 1 - noise) * stiffness;
        const envelope = Math.sin(Math.PI * Math.min(.5, progress * 9)) * (1 - progress) ** 3;
        const body = Math.sin(Math.PI * 2 * (resonance - progress * 36) * time);
        samples[Math.floor(offset * rate) + sample] += gain * envelope * (noise + (resonance ? body * .42 : 0));
      }
    }
    stroke(0, .067, .14, .84, 660);
    stroke(.044, .095, .25, .48, 245);
    stroke(.076, .29, .19, .28, 0);
    if (impactMs !== undefined) {
      stroke(impactMs / 1000, .16, .38, .22, 122);
      stroke(impactMs / 1000 + .005, .065, .19, .82, 820);
      stroke(impactMs / 1000 + .088, .09, .12, .35, 185);
    }
    source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
  } catch {
    stopFeedback();
  }
}
