import { useState, useEffect, useRef } from 'react';

export function useVoiceInput(onTranscriptChange) {
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef(null);
  const callbackRef = useRef(onTranscriptChange);

  // Keep callback ref current without recreating the recognition engine
  useEffect(() => {
    callbackRef.current = onTranscriptChange;
  }, [onTranscriptChange]);

  useEffect(() => {
    // Graceful check for cross-browser web speech recognition engines
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onresult = (event) => {
      let currentTranscript = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        currentTranscript += event.results[i][0].transcript;
      }
      if (currentTranscript) {
        callbackRef.current(currentTranscript);
      }
    };

    recognition.onerror = (event) => {
      console.error('Speech recognition pipeline error:', event.error);
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    recognitionRef.current = recognition;

    return () => {
      try { recognition.stop(); } catch (_) { /* already stopped */ }
    };
  }, []); // Created once — callback changes are picked up via ref

  const toggleListening = () => {
    if (!recognitionRef.current) {
      alert('Voice dictation is not fully supported in this browser environment. Please launch with Google Chrome or Microsoft Edge.');
      return;
    }

    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      recognitionRef.current.start();
      setIsListening(true);
    }
  };

  return { isListening, toggleListening };
}