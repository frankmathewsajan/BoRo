/** Wraps Gemini STT (MediaRecorder -> /api/transcribe), Google Web Speech (en-IN), and TTS. */
export function createVoiceLoop({ onTranscript, onStateChange, onError } = {}) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  let recorder = null;
  let stream = null;
  let active = false;
  let useGemini = false;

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

  async function startGeminiRecorder() {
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
      for (let i = 0; i < bytes.length; i += 8192) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      const base64 = btoa(bin);
      try {
        const res = await fetch('/api/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioBase64: base64, mimeType: blob.type || 'audio/webm' })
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
  }

  function startWebSpeech() {
    if (!SpeechRec) { onError?.('unsupported'); return false; }
    recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.onresult = (e) => {
      const res = e.results[e.results.length - 1];
      if (res?.isFinal) onTranscript?.(res[0].transcript, res[0].confidence ?? 1);
    };
    recognition.onerror = (e) => {
      if (['not-allowed', 'service-not-allowed', 'network', 'audio-capture'].includes(e.error)) {
        active = false;
        setState('offline');
        onError?.(e.error);
      }
    };
    recognition.onend = () => {
      if (active) recognition.start();
      else setState('idle');
    };
    active = true;
    setState('listening');
    recognition.start();
    return true;
  }

  function start() {
    if (active) return false;
    if (useGemini && navigator.mediaDevices?.getUserMedia) {
      startGeminiRecorder().catch(() => startWebSpeech());
      return true;
    }
    return startWebSpeech();
  }

  function stop() {
    active = false;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    recorder = null;
    recognition?.stop();
    recognition = null;
    setState('idle');
  }

  return { start, stop, speak, setMode, isActive: () => active, isSupported: () => Boolean(SpeechRec || useGemini) };
}
