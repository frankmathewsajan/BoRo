/** WhatsApp Hold-to-Talk + 24/7 Live Mode (VAD) + Gemini /api/process-voice + TTS. */
export function createVoiceLoop({ onToolCalls, onTranscript, onInterim, onStateChange, onError, getContext } = {}) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recorder = null;
  let stream = null;
  let audioCtx = null;
  let vadTimer = null;
  let recognition = null;
  let holdStart = 0;
  let toggleArmed = false;
  let cancelled = false;
  let liveMode = false;
  let speaking = false;
  let useGemini = false;

  const setState = (s) => onStateChange?.(s);
  const setMode = (gemini) => { useGemini = Boolean(gemini); };

  function speak(text) {
    if (!text || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    speaking = true;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-IN';
    utter.rate = 1.05;
    setState('speaking');
    const done = () => setTimeout(() => { speaking = false; setState(liveMode ? 'live' : 'idle'); }, 350);
    utter.onend = done;
    utter.onerror = done;
    window.speechSynthesis.speak(utter);
  }

  async function sendAudio(blob, mode) {
    setState('processing');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    try {
      const res = await fetch('/api/process-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64: btoa(bin), mimeType: blob.type || 'audio/webm', mode, context: getContext?.() || {} })
      });
      const data = await res.json();
      if (res.ok) onToolCalls?.(data.toolCalls || [], data.reply || '');
      else onError?.(data.error || 'gemini-failed');
    } catch {
      onError?.('offline');
    }
    setState(liveMode ? 'live' : 'idle');
  }

  function recordUtterance(mediaStream, mode, onReady) {
    const chunks = [];
    const rec = new MediaRecorder(mediaStream);
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    rec.onstop = () => {
      if (cancelled) { cancelled = false; return setState(liveMode ? 'live' : 'idle'); }
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      if (blob.size > 400) sendAudio(blob, mode);
      else setState(liveMode ? 'live' : 'idle');
    };
    rec.start();
    onReady?.(rec);
  }

  function stopHoldOrToggle() {
    if (recognition) { recognition.stop(); recognition = null; return setState('idle'); }
    if (!recorder) return;
    if (recorder.state !== 'inactive') recorder.stop();
    recorder = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  async function startHold() {
    if (liveMode) return;
    if (toggleArmed && (recorder || recognition)) {
      toggleArmed = false;
      return stopHoldOrToggle();
    }
    if (recorder || recognition) return;
    cancelled = false;
    toggleArmed = false;
    holdStart = Date.now();
    if (!useGemini && SpeechRec) {
      recognition = new SpeechRec();
      recognition.lang = 'en-IN';
      recognition.interimResults = true;
      recognition.onresult = (e) => {
        const last = e.results[e.results.length - 1];
        if (last?.isFinal) onTranscript?.(last[0].transcript, last[0].confidence ?? 1);
        else if (last) onInterim?.(last[0].transcript);
      };
      recognition.start();
      return setState('recording');
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      setState('recording');
      recordUtterance(stream, 'hold', (rec) => { recorder = rec; });
    } catch {
      onError?.('not-allowed');
    }
  }

  function endHold() {
    if (liveMode || toggleArmed) return;
    if (Date.now() - holdStart < 300) {
      toggleArmed = true; // Laptop click-to-toggle: keep recording until next click!
      return;
    }
    stopHoldOrToggle();
  }

  async function setLiveMode(enabled) {
    liveMode = Boolean(enabled);
    clearInterval(vadTimer);
    vadTimer = null;
    if (recorder && recorder.state !== 'inactive') { cancelled = true; recorder.stop(); }
    recorder = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    audioCtx?.close().catch(() => {});
    audioCtx = null;
    if (!liveMode) return setState('idle');

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      let silenceSince = 0;
      setState('live');
      vadTimer = setInterval(() => {
        if (!liveMode || speaking) return;
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) { const v = (data[i] - 128) / 128; sum += v * v; }
        const rms = Math.sqrt(sum / data.length);
        if (rms > 0.025 && !recorder) {
          silenceSince = 0;
          setState('recording');
          recordUtterance(stream, 'live', (rec) => { recorder = rec; });
        } else if (recorder) {
          if (rms < 0.015) {
            if (!silenceSince) silenceSince = Date.now();
            else if (Date.now() - silenceSince > 850) {
              const r = recorder;
              recorder = null;
              silenceSince = 0;
              if (r.state !== 'inactive') r.stop();
            }
          } else {
            silenceSince = 0;
          }
        }
      }, 100);
    } catch {
      liveMode = false;
      onError?.('not-allowed');
    }
  }

  return { startHold, endHold, setLiveMode, speak, setMode, isLive: () => liveMode };
}
