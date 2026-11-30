/** Zero-latency Web Speech fast-path + 24kbps MediaRecorder Gemini fallback + 500ms Live VAD. */
export function createVoiceLoop({ onToolCalls, onFastPath, onTranscript, onInterim, onStateChange, onError, getContext } = {}) {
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
  let lastSpeech = '';

  const setState = (s) => onStateChange?.(s);
  const setMode = (gemini) => { useGemini = Boolean(gemini); };

  function speak(text) {
    if (!text || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    speaking = true;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-IN';
    utter.rate = 1.08;
    setState('speaking');
    const done = () => setTimeout(() => { speaking = false; setState(liveMode ? 'live' : 'idle'); }, 300);
    utter.onend = done;
    utter.onerror = done;
    window.speechSynthesis.speak(utter);
  }

  async function toBase64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(bin);
  }

  async function processBlob(blob, mode, spokenText) {
    const fastMatched = spokenText && onFastPath?.(spokenText);
    const mimeType = blob.type || 'audio/webm';
    if (fastMatched) {
      toBase64(blob).then((audioBase64) => fetch('/api/audio-logs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64, mimeType, mode, transcript: spokenText, outcome: 'fast-path' })
      })).catch(() => {});
      return setState(liveMode ? 'live' : 'idle');
    }
    if (!useGemini) {
      if (spokenText) onTranscript?.(spokenText, 0.9);
      return setState(liveMode ? 'live' : 'idle');
    }
    setState('processing');
    try {
      const audioBase64 = await toBase64(blob);
      const res = await fetch('/api/process-voice', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64, mimeType, mode, context: getContext?.() || {} })
      });
      const data = await res.json();
      if (res.ok) onToolCalls?.(data.toolCalls || [], data.reply || '');
      else onError?.(data.error || 'gemini-failed');
    } catch {
      onError?.('offline');
    }
    setState(liveMode ? 'live' : 'idle');
  }

  function startPreview() {
    lastSpeech = '';
    if (!SpeechRec) return;
    recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (e) => {
      if (speaking) return;
      let txt = '';
      for (let i = 0; i < e.results.length; i += 1) txt += `${e.results[i][0].transcript} `;
      lastSpeech = txt.trim();
      if (lastSpeech) onInterim?.(lastSpeech);
    };
    recognition.onerror = () => {};
    try { recognition.start(); } catch { /* ignore */ }
  }

  function recordUtterance(mediaStream, mode, onReady) {
    const chunks = [];
    const rec = new MediaRecorder(mediaStream, { audioBitsPerSecond: 24000 });
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    rec.onstop = () => {
      const spoken = lastSpeech;
      recognition?.abort();
      recognition = null;
      if (cancelled) { cancelled = false; return setState(liveMode ? 'live' : 'idle'); }
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      if (blob.size > 400) processBlob(blob, mode, spoken);
      else setState(liveMode ? 'live' : 'idle');
    };
    rec.start();
    startPreview();
    onReady?.(rec);
  }

  function stopHoldOrToggle() {
    if (!recorder) return;
    if (recorder.state !== 'inactive') recorder.stop();
    recorder = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  async function startHold() {
    if (liveMode) return;
    if (toggleArmed && recorder) { toggleArmed = false; return stopHoldOrToggle(); }
    if (recorder) return;
    cancelled = false;
    toggleArmed = false;
    holdStart = Date.now();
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
    if (Date.now() - holdStart < 300) { toggleArmed = true; return; }
    stopHoldOrToggle();
  }

  async function setLiveMode(enabled) {
    liveMode = Boolean(enabled);
    clearInterval(vadTimer);
    vadTimer = null;
    recognition?.abort();
    recognition = null;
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
            else if (Date.now() - silenceSince > 500) {
              const r = recorder;
              recorder = null;
              silenceSince = 0;
              if (r.state !== 'inactive') r.stop();
            }
          } else {
            silenceSince = 0;
          }
        }
      }, 80);
    } catch {
      liveMode = false;
      onError?.('not-allowed');
    }
  }

  return { startHold, endHold, setLiveMode, speak, setMode, isLive: () => liveMode };
}
