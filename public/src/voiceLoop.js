/** Wraps Gemini STT (MediaRecorder -> /api/transcribe), Google Web Speech (en-IN) live preview, and TTS. */
export function createVoiceLoop({ onTranscript, onInterim, onStateChange, onError, getContext } = {}) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  let recorder = null;
  let stream = null;
  let active = false;
  let useGemini = false;
  let livePreview = '';

  const setState = (state) => onStateChange?.(state);
  const setMode = (geminiEnabled) => { useGemini = Boolean(geminiEnabled); };

  function speak(text) {
    if (!text || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-IN';
    utter.rate = 1.02;
    setState('speaking');
    utter.onend = () => setState(active ? 'listening' : 'idle');
    utter.onerror = () => setState(active ? 'listening' : 'idle');
    window.speechSynthesis.speak(utter);
  }

  function startPreviewRec(standalone) {
    if (!SpeechRec) return false;
    recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i += 1) text += `${e.results[i][0].transcript} `;
      livePreview = text.trim();
      if (livePreview) onInterim?.(livePreview);
      const last = e.results[e.results.length - 1];
      if (standalone && last?.isFinal) onTranscript?.(last[0].transcript, last[0].confidence ?? 1);
    };
    recognition.onerror = (e) => {
      if (standalone && ['not-allowed', 'service-not-allowed', 'network', 'audio-capture'].includes(e.error)) {
        active = false;
        setState('offline');
        onError?.(e.error);
      }
    };
    recognition.onend = () => { if (active && standalone) recognition.start(); else if (standalone) setState('idle'); };
    try { recognition.start(); } catch { /* ignore preview start errors */ }
    return true;
  }

  async function startGeminiRecorder() {
    const chunks = [];
    livePreview = '';
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    recorder.onstop = async () => {
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      setState('processing');
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
      try {
        const res = await fetch('/api/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioBase64: btoa(bin), mimeType: blob.type || 'audio/webm', context: getContext?.() || {} })
        });
        const data = await res.json();
        if (res.ok && data.transcript) onTranscript?.(data.transcript, 0.95);
        else if (livePreview) onTranscript?.(livePreview, 0.85);
        else onError?.(data.error || 'gemini-failed');
      } catch {
        if (livePreview) onTranscript?.(livePreview, 0.85);
        else onError?.('offline');
      }
      setState('idle');
    };
    active = true;
    setState('listening');
    recorder.start();
    startPreviewRec(false);
  }

  function start() {
    if (active) return false;
    if (useGemini && navigator.mediaDevices?.getUserMedia) {
      startGeminiRecorder().catch(() => {
        active = true;
        setState('listening');
        if (!startPreviewRec(true)) onError?.('unsupported');
      });
      return true;
    }
    if (!startPreviewRec(true)) { onError?.('unsupported'); return false; }
    active = true;
    setState('listening');
    return true;
  }

  function stop() {
    active = false;
    recognition?.stop();
    recognition = null;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    recorder = null;
    if (!useGemini) setState('idle');
  }

  return { start, stop, speak, setMode, isActive: () => active, isSupported: () => Boolean(SpeechRec || useGemini) };
}
