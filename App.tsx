import React, { useState, useCallback, useEffect, useRef } from 'react';
import { TranslatorCard } from './components/TranslatorCard';
import { HistorySidebar } from './components/HistorySidebar';
import type { TranslationHistoryItem, Language } from './types';
import { SUPPORTED_LANGUAGES } from './constants';
import {
  detectLanguage,
  translateText,
  textToSpeech,
  generateImage,
} from './services/geminiService';
import { decode, decodeAudioData } from './utils/audio';

// Extend the Window interface for the SpeechRecognition API
interface IWindow extends Window {
  SpeechRecognition: any;
  webkitSpeechRecognition: any;
}

const App: React.FC = () => {
  const [sourceText, setSourceText] = useState<string>('');
  const [translatedText, setTranslatedText] = useState<string>('');
  const [sourceLang, setSourceLang] = useState<Language>(SUPPORTED_LANGUAGES[0]); // 'auto'
  const [targetLang, setTargetLang] = useState<Language>(SUPPORTED_LANGUAGES.find(l => l.code === 'en') || SUPPORTED_LANGUAGES[1]);
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [transcription, setTranscription] = useState<string | null>(null);
  const [sourceTranscription, setSourceTranscription] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [history, setHistory] = useState<TranslationHistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isSpeakingSource, setIsSpeakingSource] = useState(false);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [copySuccess, setCopySuccess] = useState(false);
  const [copySourceSuccess, setCopySourceSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<any>(null);
  const audioContextRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    // FIX: Cast window to unknown first to avoid TypeScript error when accessing prefixed SpeechRecognition API.
    const SpeechRecognition = (window as unknown as IWindow).SpeechRecognition || (window as unknown as IWindow).webkitSpeechRecognition;
    if (SpeechRecognition) {
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = false;
      recognitionRef.current.lang = 'en-US';
      recognitionRef.current.interimResults = false;
      recognitionRef.current.maxAlternatives = 1;

      recognitionRef.current.onresult = (event: any) => {
        const text = event.results[0][0].transcript;
        setSourceText(text);
        setIsRecording(false);
      };

      recognitionRef.current.onerror = (event: any) => {
        setError(`Speech recognition error: ${event.error}`);
        setIsRecording(false);
      };
      
      recognitionRef.current.onend = () => {
        setIsRecording(false);
      };
    }
  }, []);

  const handleTranslate = useCallback(async () => {
    if (!sourceText.trim()) return;

    setIsLoading(true);
    setError(null);
    setTranslatedText('');
    setTranscription(null);
    setSourceTranscription(null);
    setImageUrl(null);

    try {
      let finalSourceLangCode = sourceLang.code;
      if (sourceLang.code === 'auto') {
        const detected = await detectLanguage(sourceText);
        const detectedLangInfo = SUPPORTED_LANGUAGES.find(l => l.code === detected);
        setDetectedLang(detectedLangInfo ? detectedLangInfo.name : detected.toUpperCase());
        finalSourceLangCode = detected;
      } else {
        setDetectedLang(null);
      }
      
      if (finalSourceLangCode === targetLang.code) {
        setTranslatedText(sourceText);
        setIsLoading(false);
        return;
      }

      const { translation, transcription: ipa, sourceTranscription: ipaSource } = await translateText(sourceText, finalSourceLangCode, targetLang.code);
      setTranslatedText(translation);
      setTranscription(ipa);
      setSourceTranscription(ipaSource);

      const newHistoryItem: TranslationHistoryItem = {
        id: Date.now().toString(),
        sourceText,
        translatedText: translation,
        sourceLang: sourceLang.name,
        targetLang: targetLang.name,
      };
      setHistory(prev => [newHistoryItem, ...prev.slice(0, 19)]);
    } catch (e: any) {
      setError(`Translation failed: ${e.message}`);
    } finally {
      setIsLoading(false);
    }
  }, [sourceText, sourceLang, targetLang]);

  const handleSwapLanguages = () => {
    if (sourceLang.code === 'auto') return;
    setSourceText(translatedText);
    setTranslatedText(sourceText);
    const currentSource = sourceLang;
    setSourceLang(targetLang);
    setTargetLang(currentSource);
    setDetectedLang(null);
    setSourceTranscription(transcription);
    setTranscription(sourceTranscription);
  };
  
  const handleVoiceInput = () => {
    if (!recognitionRef.current) {
      setError("Speech recognition is not supported in this browser.");
      return;
    }
    if (isRecording) {
      recognitionRef.current.stop();
      setIsRecording(false);
    } else {
      recognitionRef.current.lang = sourceLang.code === 'auto' ? 'en-US' : sourceLang.code;
      recognitionRef.current.start();
      setIsRecording(true);
      setError(null);
    }
  };

  const handleSourceTextToSpeech = async () => {
    if (!sourceText.trim() || isSpeakingSource) return;

    setIsSpeakingSource(true);
    setError(null);
    try {
        if (!audioContextRef.current) {
             audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
        }
        const audioContext = audioContextRef.current;
        
        let langCode = sourceLang.code;
        if (langCode === 'auto') {
            langCode = await detectLanguage(sourceText);
        }
        const langInfo = SUPPORTED_LANGUAGES.find(l => l.code === langCode);
        const langName = langInfo ? langInfo.name : 'English'; 

        const base64Audio = await textToSpeech(sourceText, langName);
        const audioBuffer = await decodeAudioData(
            decode(base64Audio),
            audioContext,
            24000,
            1,
        );
        const source = audioContext.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(audioContext.destination);
        source.start();
        source.onended = () => {
            setIsSpeakingSource(false);
        };
    } catch (e: any) {
        setError(`Text-to-speech for source failed: ${e.message}`);
        setIsSpeakingSource(false);
    }
  };

  const handleTextToSpeech = async () => {
    if (!translatedText || isSpeaking) return;

    setIsSpeaking(true);
    setError(null);
    try {
        if (!audioContextRef.current) {
             audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
        }
        const audioContext = audioContextRef.current;
        const base64Audio = await textToSpeech(translatedText, targetLang.name);
        const audioBuffer = await decodeAudioData(
            decode(base64Audio),
            audioContext,
            24000,
            1,
        );
        const source = audioContext.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(audioContext.destination);
        source.start();
        source.onended = () => {
            setIsSpeaking(false);
        };
    } catch (e: any) {
        setError(`Text-to-speech failed: ${e.message}`);
        setIsSpeaking(false);
    }
  };

  const handleGenerateImage = async () => {
      if (!translatedText) return;
      setIsGeneratingImage(true);
      setImageUrl(null);
      setError(null);
      try {
          // Use only the first few words for a better image prompt
          const prompt = translatedText.split(' ').slice(0, 5).join(' ');
          const base64Image = await generateImage(prompt);
          setImageUrl(`data:image/png;base64,${base64Image}`);
      } catch(e: any) {
          setError(`Image generation failed: ${e.message}`);
      } finally {
          setIsGeneratingImage(false);
      }
  };

  const handleClearText = () => {
    setSourceText('');
    setTranslatedText('');
    setDetectedLang(null);
    setTranscription(null);
    setSourceTranscription(null);
    setImageUrl(null);
    setError(null);
  };
  
  const handleCopySource = async () => {
    if (!sourceText || copySourceSuccess) return;
    try {
      await navigator.clipboard.writeText(sourceText);
      setCopySourceSuccess(true);
      setTimeout(() => setCopySourceSuccess(false), 2000);
    } catch (err) {
      setError("Failed to copy source text to clipboard.");
    }
  };

  const handleCopy = async () => {
    if (!translatedText || copySuccess) return;
    try {
      await navigator.clipboard.writeText(translatedText);
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2000);
    } catch (err) {
      setError("Failed to copy text to clipboard.");
    }
  };

  const loadFromHistory = (item: TranslationHistoryItem) => {
    const newSourceLang = SUPPORTED_LANGUAGES.find(l => l.name === item.sourceLang) || SUPPORTED_LANGUAGES[0];
    const newTargetLang = SUPPORTED_LANGUAGES.find(l => l.name === item.targetLang) || SUPPORTED_LANGUAGES[1];
    setSourceText(item.sourceText);
    setTranslatedText(item.translatedText);
    setSourceLang(newSourceLang);
    setTargetLang(newTargetLang);
    setTranscription(null);
    setSourceTranscription(null);
    setImageUrl(null);
    setError(null);
    setDetectedLang(null);
  };


  return (
    <div className="min-h-screen w-full bg-gradient-to-br from-purple-50 to-blue-100 dark:from-gray-900 dark:to-slate-800 text-slate-800 dark:text-slate-200 font-sans p-4 sm:p-6 lg:p-8 flex flex-col lg:flex-row gap-8 items-start justify-center">
      <HistorySidebar history={history} onItemClick={loadFromHistory} />
      <div className="w-full max-w-2xl mx-auto flex-grow">
        <TranslatorCard
          sourceText={sourceText}
          setSourceText={setSourceText}
          translatedText={translatedText}
          sourceLang={sourceLang}
          setSourceLang={setSourceLang}
          targetLang={targetLang}
          setTargetLang={setTargetLang}
          detectedLang={detectedLang}
          transcription={transcription}
          sourceTranscription={sourceTranscription}
          isLoading={isLoading}
          isRecording={isRecording}
          isSpeaking={isSpeaking}
          isSpeakingSource={isSpeakingSource}
          isGeneratingImage={isGeneratingImage}
          copySuccess={copySuccess}
          copySourceSuccess={copySourceSuccess}
          onTranslate={handleTranslate}
          onSwapLanguages={handleSwapLanguages}
          onVoiceInput={handleVoiceInput}
          onTextToSpeech={handleTextToSpeech}
          onSourceTextToSpeech={handleSourceTextToSpeech}
          onGenerateImage={handleGenerateImage}
          onClearText={handleClearText}
          onCopy={handleCopy}
          onCopySource={handleCopySource}
        />
        {error && (
            <div className="mt-4 p-4 text-center bg-red-100 dark:bg-red-900/50 text-red-700 dark:text-red-300 rounded-2xl">
                <p>{error}</p>
            </div>
        )}
        {isGeneratingImage && (
            <div className="mt-8 w-full aspect-square bg-glass-bg-light dark:bg-glass-bg-dark border border-glass-border-light dark:border-glass-border-dark shadow-xl rounded-3xl backdrop-blur-lg flex items-center justify-center flex-col gap-4">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-purple-500"></div>
              <p className="text-lg">Generating image...</p>
            </div>
        )}
        {imageUrl && (
            <div className="mt-8 w-full p-4 bg-glass-bg-light dark:bg-glass-bg-dark border border-glass-border-light dark:border-glass-border-dark shadow-xl rounded-3xl backdrop-blur-lg">
                <img src={imageUrl} alt={translatedText} className="w-full rounded-2xl aspect-square object-cover" />
                <p className="text-center mt-3 text-lg font-medium italic">"{translatedText}"</p>
            </div>
        )}
      </div>
    </div>
  );
};

export default App;
