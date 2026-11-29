/** Fast Web Speech (en-IN) primary STT with automatic Gemini (/api/transcribe) fallback and TTS. */
export function createVoiceLoop({ onTranscript, onInterim, onStateChange, onError, getContext } = {}) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  let recorder = null;
  let stream = null;
  let active = false;
  let speaking = false;
  let useGemini = false;

  const setState = (state) => onStateChange?.(state);
  const setMode = (geminiEnabled) => { useGemini = Boolean(geminiEnabled); };

  function speak(text) {
    if (!text || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    speaking = true;
    recognition?.abort();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-IN';
    utter.rate = 1.02;
    setState('speaking');
    const done = () => {
      setTimeout(() => {
        speaking = false;
        setState(active ? 'listening' : 'idle');
        if (active && recognition) { try { recognition.start(); } catch { /* ignore */ } }
      }, 350);
    };
    utter.onend = done;
    utter.onerror = done;
    window.speechSynthesis.speak(utter);
  }

  async function startGeminiFallback() {
    if (!useGemini || !navigator.mediaDevices?.getUserMedia) return false;
    const chunks = [];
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
        else onError?.(data.error || 'gemini-failed');
      } catch {
        onError?.('offline');
      }
      setState('idle');
    };
    active = true;
    setState('listening');
    recorder.start();
    return true;
  }

  function startWebSpeech() {
    if (!SpeechRec) return false;
    recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (e) => {
      if (speaking) return;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        const res = e.results[i];
        if (res.isFinal) onTranscript?.(res[0].transcript, res[0].confidence ?? 1);
        else interim += res[0].transcript;
      }
      if (interim.trim()) onInterim?.(interim.trim());
    };
    recognition.onerror = (e) => {
      if (speaking && e.error === 'aborted') return;
      if (['not-allowed', 'service-not-allowed', 'network', 'audio-capture'].includes(e.error)) {
        active = false;
        recognition = null;
        if (e.error !== 'not-allowed' && useGemini) {
          startGeminiFallback().catch(() => { setState('offline'); onError?.(e.error); });
        } else {
          setState('offline');
          onError?.(e.error);
        }
      }
    };
    recognition.onend = () => {
      if (speaking) return;
      if (active) { try { recognition.start(); } catch { /* ignore */ } }
      else if (!recorder) setState('idle');
    };
    active = true;
    setState('listening');
    recognition.start();
    return true;
  }

  function start() {
    if (active) return false;
    if (startWebSpeech()) return true;
    startGeminiFallback().catch(() => onError?.('unsupported'));
    return useGemini;
  }

  function stop() {
    active = false;
    recognition?.stop();
    recognition = null;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    else setState('idle');
    recorder = null;
  }

  return { start, stop, speak, setMode, isActive: () => active, isSupported: () => Boolean(SpeechRec || useGemini) };
}
