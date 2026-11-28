/** Monitors ambient microphone dB levels and supports 85 dB street noise simulation. */
export function createAudioMonitor({ onLevel } = {}) {
  let ctx = null;
  let stream = null;
  let timer = null;
  let simulatedNoise = false;
  let currentDb = 54;

  const emit = () => onLevel?.({ db: currentDb, noisy: simulatedNoise || currentDb >= 80 });

  return {
    isNoisy: () => simulatedNoise || currentDb >= 80,

    setSimulatedNoise(enabled) {
      simulatedNoise = Boolean(enabled);
      currentDb = simulatedNoise ? 85 : 54;
      emit();
    },

    async start() {
      if (timer || !navigator.mediaDevices?.getUserMedia) return emit();
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        timer = setInterval(() => {
          if (simulatedNoise) return emit();
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          currentDb = Math.max(40, Math.min(95, Math.round(90 + 20 * Math.log10(rms + 1e-4))));
          emit();
        }, 300);
      } catch {
        emit();
      }
    },

    stop() {
      clearInterval(timer);
      timer = null;
      stream?.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => {});
      stream = null;
      ctx = null;
    }
  };
}
