/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useRef, ChangeEvent, DragEvent } from 'react';
import { 
  Play, 
  Square, 
  Languages, 
  Settings2, 
  History, 
  Trash2, 
  Sparkles,
  RefreshCcw,
  Mic,
  MicOff,
  Download,
  FileAudio,
  Volume2,
  FileText,
  Upload,
  Check,
  AlertCircle,
  FileUp,
  Sliders,
  Copy,
  Radio,
  Key,
  LogIn,
  LogOut,
  User as UserIcon,
  ShieldCheck,
  ExternalLink,
  Save,
  Eye,
  EyeOff
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { GoogleGenAI } from "@google/genai";
import { 
  convertBlobToAudioFormat, 
  convertBlobToWav, 
  rawPcmToWav, 
  extractTextFromFile 
} from './utils/audio';
import { 
  auth, 
  googleProvider, 
  signInWithPopup, 
  firebaseSignOut, 
  signInAnonymously,
  onAuthStateChanged,
  testFirestoreConnection,
  db,
  doc,
  getDoc,
  setDoc,
  collection,
  getDocs,
  deleteDoc,
  User
} from './lib/firebase';

interface HistoryItem {
  id: string;
  text: string;
  language: string;
  timestamp: number;
  type: 'tts' | 'stt';
  fileName?: string;
}

type Mode = 'tts' | 'stt';
type ExportFormat = 'mp3' | 'wav';

interface AIVoice {
  id: string;
  name: string;
  gender: string;
  description: string;
}

const AI_VOICES: AIVoice[] = [
  { id: 'Kore', name: 'Kore', gender: 'Female', description: 'Studio Broadcast • Natural & Clear' },
  { id: 'Puck', name: 'Puck', gender: 'Male', description: 'Dynamic & Expressive' },
  { id: 'Charon', name: 'Charon', gender: 'Male', description: 'Deep Cinematic • Authoritative' },
  { id: 'Aoede', name: 'Aoede', gender: 'Female', description: 'Warm • Melodic & Engaging' },
  { id: 'Fenrir', name: 'Fenrir', gender: 'Male', description: 'Commanding • Confident' },
];

const SAMPLE_TEXTS = [
  {
    title: 'Technology & AI',
    text: 'Artificial intelligence and neural audio synthesis are transforming how we communicate across languages, bridging cultures with expressive, natural human voice.'
  },
  {
    title: 'Multilingual Greeting',
    text: 'Welcome to VoxAI Studio. We provide seamless text to speech conversion, instant voice translation, and high-fidelity audio downloads in MP3 and WAV formats.'
  },
  {
    title: 'Audiobook Excerpt',
    text: 'The evening sky shimmered in deep violet and indigo. In the quiet observatory atop the misty cliffs, a new signal finally pierced through the cosmic silence.'
  }
];

const TARGET_LANGUAGES = [
  'English', 'Spanish', 'French', 'German', 'Japanese', 
  'Chinese (Mandarin)', 'Italian', 'Portuguese', 'Korean', 
  'Russian', 'Arabic', 'Hindi', 'Dutch', 'Swedish', 'Polish', 'Turkish'
];

export default function App() {
  // Auth & User State
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [userSavedApiKey, setUserSavedApiKey] = useState<string>('');
  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  const [showApiKeyText, setShowApiKeyText] = useState(false);
  const [isSavingApiKey, setIsSavingApiKey] = useState(false);
  const [apiKeySuccessNotice, setApiKeySuccessNotice] = useState<string | null>(null);

  // Common State
  const [mode, setMode] = useState<Mode>('tts');
  const [text, setText] = useState('');
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [isTranslating, setIsTranslating] = useState(false);
  const [targetLang, setTargetLang] = useState('English');
  const [copied, setCopied] = useState(false);

  // File Upload State
  const [uploadedFile, setUploadedFile] = useState<{ name: string; size: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // TTS State
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoice, setSelectedVoice] = useState<SpeechSynthesisVoice | null>(null);
  const [selectedAIVoice, setSelectedAIVoice] = useState<string>('Kore');
  const [rate, setRate] = useState(1);
  const [pitch, setPitch] = useState(1);
  const [volume, setVolume] = useState(1);
  const [useAIVoice, setUseAIVoice] = useState(true);
  
  // Audio playback & download states
  const [lastAudioBlob, setLastAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('mp3');
  const [isExporting, setIsExporting] = useState(false);
  const [downloadSuccessNotice, setDownloadSuccessNotice] = useState<string | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  // STT State
  const [isRecording, setIsRecording] = useState(false);
  const [transcriptionStatus, setTranscriptionStatus] = useState<string>('Idle');
  const [recordedAudioBlob, setRecordedAudioBlob] = useState<Blob | null>(null);
  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;

  // Active Gemini AI Instance helper
  const getAIClient = () => {
    // Prefer user's personal free Gemini API key if provided, fallback to environment key
    const activeKey = userSavedApiKey || process.env.GEMINI_API_KEY || '';
    return new GoogleGenAI({ apiKey: activeKey });
  };

  // Listen to Auth State & Sync User Profile
  useEffect(() => {
    testFirestoreConnection();

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      setIsAuthLoading(false);

      if (user) {
        // Load user settings and API key from Firestore
        try {
          const userDocRef = doc(db, 'users', user.uid);
          const userDoc = await getDoc(userDocRef);
          if (userDoc.exists()) {
            const data = userDoc.data();
            if (data.customGeminiApiKey) {
              setUserSavedApiKey(data.customGeminiApiKey);
              setApiKeyInput(data.customGeminiApiKey);
            }
            if (data.preferredAIVoice) setSelectedAIVoice(data.preferredAIVoice);
            if (data.preferredExportFormat) setExportFormat(data.preferredExportFormat);
          }

          // Fetch user history from Firestore
          const historyRef = collection(db, 'users', user.uid, 'history');
          const snapshot = await getDocs(historyRef);
          const loadedHistory: HistoryItem[] = [];
          snapshot.forEach((docItem) => {
            const d = docItem.data();
            loadedHistory.push({
              id: docItem.id,
              text: d.text,
              language: d.language,
              timestamp: new Date(d.createdAt).getTime() || Date.now(),
              type: d.type,
              fileName: d.fileName
            });
          });
          loadedHistory.sort((a, b) => b.timestamp - a.timestamp);
          if (loadedHistory.length > 0) {
            setHistory(loadedHistory);
          }
        } catch (e) {
          console.error("Error loading user profile from Firestore:", e);
        }
      } else {
        // Load local fallback key & history
        const localKey = localStorage.getItem('voxai_custom_api_key') || '';
        setUserSavedApiKey(localKey);
        setApiKeyInput(localKey);

        const savedHistory = localStorage.getItem('voxai_history');
        if (savedHistory) {
          try {
            setHistory(JSON.parse(savedHistory));
          } catch (e) {
            console.error('Failed to parse history from localStorage', e);
          }
        }
      }
    });

    return () => unsubscribe();
  }, []);

  // Initialize Speech Synthesis & Speech Recognition
  useEffect(() => {
    if (synth) {
      const loadVoices = () => {
        const availableVoices = synth.getVoices();
        setVoices(availableVoices);
        if (availableVoices.length > 0 && !selectedVoice) {
          const preferred = availableVoices.find(v => v.lang.includes('en-US')) || availableVoices[0];
          setSelectedVoice(preferred);
        }
      };

      loadVoices();
      if (synth.onvoiceschanged !== undefined) {
        synth.onvoiceschanged = loadVoices;
      }
    }

    // Initialize Web Speech Recognition
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      try {
        recognitionRef.current = new SpeechRecognition();
        recognitionRef.current.continuous = true;
        recognitionRef.current.interimResults = true;

        recognitionRef.current.onresult = (event: any) => {
          let currentTranscript = '';
          for (let i = 0; i < event.results.length; ++i) {
            currentTranscript += event.results[i][0].transcript;
          }
          setText(currentTranscript);
        };

        recognitionRef.current.onend = () => {
          setIsRecording(false);
        };
      } catch (err) {
        console.warn('SpeechRecognition initialization error:', err);
      }
    }

    return () => {
      if (recognitionRef.current) recognitionRef.current.stop();
      if (synth && synth.speaking) synth.cancel();
    };
  }, []);

  // Save history item locally and to Firestore
  const saveToHistory = async (txt: string, type: Mode, fileName?: string) => {
    if (!txt.trim()) return;
    const newItem: HistoryItem = {
      id: crypto.randomUUID(),
      text: txt,
      language: mode === 'tts' ? (useAIVoice ? `AI (${selectedAIVoice})` : (selectedVoice?.lang || 'Native')) : 'Audio Input',
      timestamp: Date.now(),
      type,
      fileName,
    };
    const newHistory = [newItem, ...history.filter(h => h.text !== txt)].slice(0, 20);
    setHistory(newHistory);
    localStorage.setItem('voxai_history', JSON.stringify(newHistory));

    // Save to Firestore if user is authenticated
    if (currentUser) {
      try {
        const itemRef = doc(db, 'users', currentUser.uid, 'history', newItem.id);
        await setDoc(itemRef, {
          id: newItem.id,
          userId: currentUser.uid,
          text: newItem.text,
          language: newItem.language,
          type: newItem.type,
          fileName: newItem.fileName || null,
          createdAt: new Date(newItem.timestamp).toISOString()
        });
      } catch (err) {
        console.error("Could not sync history to Firestore:", err);
      }
    }
  };

  // Handle Google Sign In
  const handleGoogleSignIn = async () => {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const user = result.user;
      // Initialize or update user document
      const userDocRef = doc(db, 'users', user.uid);
      await setDoc(userDocRef, {
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || '',
        photoURL: user.photoURL || '',
        updatedAt: new Date().toISOString()
      }, { merge: true });
    } catch (err: any) {
      console.error("Sign in failed:", err);
      // If popup fails due to iframe sandbox, offer anonymous sign in
      if (err?.code === 'auth/popup-blocked' || err?.code === 'auth/cancelled-popup-request') {
        alert("Popups are blocked in the iframe preview. You can also test with Anonymous Sign-In or open in a new tab.");
      }
    }
  };

  // Handle Anonymous / Guest Sign In
  const handleAnonymousSignIn = async () => {
    try {
      await signInAnonymously(auth);
    } catch (err) {
      console.error("Anonymous sign in failed:", err);
    }
  };

  // Handle Sign Out
  const handleSignOut = async () => {
    try {
      await firebaseSignOut(auth);
      setUserSavedApiKey('');
      setApiKeyInput('');
    } catch (err) {
      console.error("Sign out failed:", err);
    }
  };

  // Save User's Personal Gemini API Key
  const handleSaveApiKey = async () => {
    setIsSavingApiKey(true);
    const cleanedKey = apiKeyInput.trim();
    setUserSavedApiKey(cleanedKey);
    localStorage.setItem('voxai_custom_api_key', cleanedKey);

    if (currentUser) {
      try {
        const userDocRef = doc(db, 'users', currentUser.uid);
        await setDoc(userDocRef, {
          uid: currentUser.uid,
          customGeminiApiKey: cleanedKey,
          preferredAIVoice: selectedAIVoice,
          preferredExportFormat: exportFormat,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      } catch (err) {
        console.error("Failed to save API key to Firestore:", err);
      }
    }

    setIsSavingApiKey(false);
    setShowApiKeyModal(false);
    setApiKeySuccessNotice(cleanedKey ? 'Personal Gemini API key connected' : 'Removed custom API key');
    setTimeout(() => setApiKeySuccessNotice(null), 4000);
  };

  // Text File Upload Handler
  const handleTextFileUpload = async (file: File) => {
    try {
      const extracted = await extractTextFromFile(file);
      setText(extracted.text);
      setUploadedFile({ name: extracted.name, size: extracted.size });
      setLastAudioBlob(null);
      setAudioUrl(null);
      saveToHistory(extracted.text, 'tts', extracted.name);
    } catch (err) {
      console.error('Failed to read text file:', err);
      alert('Could not read the uploaded text file. Please ensure it contains readable text.');
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      if (mode === 'tts') {
        await handleTextFileUpload(file);
      } else {
        await handleAudioFileUpload(file);
      }
    }
  };

  // Generate Audio Blob using Gemini 3.1 Flash TTS
  const generateGeminiAudio = async (textToSpeak: string): Promise<Blob | null> => {
    try {
      const aiClient = getAIClient();
      const response = await aiClient.models.generateContent({
        model: "gemini-3.1-flash-tts-preview",
        contents: [{ parts: [{ text: textToSpeak }] }],
        config: {
          //@ts-ignore - responseModalities supported on preview TTS
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: selectedAIVoice },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (base64Audio) {
        const rawBytes = Uint8Array.from(atob(base64Audio), c => c.charCodeAt(0));
        // Wrap raw 24kHz 16-bit PCM in a standard RIFF WAV container for universal playback and decoding
        return rawPcmToWav(rawBytes, 24000, 1);
      }
      return null;
    } catch (error: any) {
      console.error('AI Voice synthesis error:', error);
      if (error?.message?.includes('API_KEY_INVALID') || error?.message?.includes('403')) {
        alert("Your Gemini API key was not recognized or has insufficient permissions. Please check your key in the settings.");
        setShowApiKeyModal(true);
      }
      return null;
    }
  };

  // Perform TTS Playback
  const handlePlayTTS = async () => {
    if (!text.trim()) return;

    if (isPlaying) {
      stopPlayback();
      return;
    }

    if (useAIVoice) {
      setIsSynthesizing(true);
      try {
        let audioBlob = lastAudioBlob;
        if (!audioBlob) {
          audioBlob = await generateGeminiAudio(text);
          if (audioBlob) {
            setLastAudioBlob(audioBlob);
            const newUrl = URL.createObjectURL(audioBlob);
            setAudioUrl(newUrl);
          }
        }

        if (audioBlob) {
          const url = audioUrl || URL.createObjectURL(audioBlob);
          if (!audioUrl) setAudioUrl(url);

          if (!audioPlayerRef.current) {
            audioPlayerRef.current = new Audio(url);
          } else {
            audioPlayerRef.current.src = url;
          }

          audioPlayerRef.current.playbackRate = rate;
          audioPlayerRef.current.volume = volume;

          audioPlayerRef.current.onplay = () => setIsPlaying(true);
          audioPlayerRef.current.onended = () => setIsPlaying(false);
          audioPlayerRef.current.onerror = () => setIsPlaying(false);

          await audioPlayerRef.current.play();
          saveToHistory(text, 'tts', uploadedFile?.name);
        } else {
          speakNative();
        }
      } catch (err) {
        console.error('Playback error:', err);
        speakNative();
      } finally {
        setIsSynthesizing(false);
      }
    } else {
      speakNative();
    }
  };

  const speakNative = () => {
    if (!synth || !text.trim()) return;
    if (synth.speaking) synth.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    if (selectedVoice) utterance.voice = selectedVoice;
    utterance.rate = rate;
    utterance.pitch = pitch;
    utterance.volume = volume;

    utterance.onstart = () => setIsPlaying(true);
    utterance.onend = () => setIsPlaying(false);
    utterance.onerror = () => setIsPlaying(false);

    synth.speak(utterance);
    saveToHistory(text, 'tts', uploadedFile?.name);
  };

  const stopPlayback = () => {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current.currentTime = 0;
    }
    if (synth && synth.speaking) {
      synth.cancel();
    }
    setIsPlaying(false);
  };

  // Convert & Download Audio File from Text
  const handleDownloadAudio = async (format: ExportFormat = exportFormat) => {
    if (!text.trim()) return;
    setIsExporting(true);
    try {
      let baseBlob = lastAudioBlob;

      if (!baseBlob) {
        setIsSynthesizing(true);
        baseBlob = await generateGeminiAudio(text);
        if (baseBlob) {
          setLastAudioBlob(baseBlob);
          const newUrl = URL.createObjectURL(baseBlob);
          setAudioUrl(newUrl);
        }
        setIsSynthesizing(false);
      }

      if (!baseBlob) {
        alert('Could not synthesize audio. Please verify your Gemini API key and connection.');
        setIsExporting(false);
        return;
      }

      // Convert to requested format (MP3 or WAV)
      const finalBlob = await convertBlobToAudioFormat(baseBlob, format, 24000);
      const extension = format;

      const fileNamePrefix = uploadedFile?.name 
        ? uploadedFile.name.replace(/\.[^/.]+$/, "") 
        : 'voxai_audio';
      
      const fileName = `${fileNamePrefix}_${Date.now()}.${extension}`;
      const downloadUrl = URL.createObjectURL(finalBlob);
      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(downloadUrl);

      setDownloadSuccessNotice(`Downloaded ${fileName}`);
      setTimeout(() => setDownloadSuccessNotice(null), 4000);
      saveToHistory(text, 'tts', uploadedFile?.name);
    } catch (err) {
      console.error('Audio export error:', err);
      alert('An error occurred while exporting audio. Please try again.');
    } finally {
      setIsExporting(false);
      setIsSynthesizing(false);
    }
  };

  // Download raw text as .txt
  const handleDownloadText = () => {
    if (!text.trim()) return;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${uploadedFile?.name || 'transcription'}_${Date.now()}.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  // Copy text to clipboard
  const handleCopyText = async () => {
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // STT Microphone Recording
  const toggleRecording = async () => {
    if (isRecording) {
      if (recognitionRef.current) recognitionRef.current.stop();
      if (mediaRecorderRef.current) mediaRecorderRef.current.stop();
      setIsRecording(false);
      setTranscriptionStatus('Completed');
      if (text) saveToHistory(text, 'stt');
    } else {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        
        if (recognitionRef.current) {
          recognitionRef.current.start();
        }
        
        const mediaRecorder = new MediaRecorder(stream);
        mediaRecorderRef.current = mediaRecorder;
        audioChunksRef.current = [];

        mediaRecorder.ondataavailable = (e) => {
          if (e.data.size > 0) audioChunksRef.current.push(e.data);
        };

        mediaRecorder.onstop = () => {
          const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
          setRecordedAudioBlob(audioBlob);
          stream.getTracks().forEach(track => track.stop());
        };

        mediaRecorder.start();
        setIsRecording(true);
        setTranscriptionStatus('Listening...');
      } catch (err) {
        console.error("Microphone access error:", err);
        alert("Microphone access was denied or is unavailable in this environment.");
      }
    }
  };

  // STT Audio File Upload
  const handleAudioFileUpload = async (file: File) => {
    setIsTranslating(true);
    setTranscriptionStatus('Analyzing Audio...');
    
    try {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = async () => {
        const base64Data = (reader.result as string).split(',')[1];
        const aiClient = getAIClient();
        
        const response = await aiClient.models.generateContent({
          model: "gemini-2.5-flash",
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { data: base64Data, mimeType: file.type || 'audio/mp3' } },
                { text: "Transcribe the spoken audio in this file accurately with proper punctuation and capitalization. Return only the transcription." }
              ]
            }
          ]
        });

        const transcribed = response.text || 'Transcription failed.';
        setText(transcribed);
        setUploadedFile({ name: file.name, size: file.size });
        saveToHistory(transcribed, 'stt', file.name);
        setIsTranslating(false);
        setTranscriptionStatus('Complete');
      };
    } catch (error) {
      console.error("File transcription error:", error);
      setIsTranslating(false);
      setTranscriptionStatus('Error');
      alert('Could not transcribe the audio file. Please check your Gemini API key.');
    }
  };

  // AI Translation
  const translateText = async () => {
    if (!text.trim() || !targetLang) return;
    setIsTranslating(true);
    try {
      const aiClient = getAIClient();
      const response = await aiClient.models.generateContent({
        model: "gemini-2.5-flash",
        contents: `Translate the following text into ${targetLang}. Preserve tone and natural fluency. Only return the exact translated text without markdown wrappers or notes:\n\n"${text}"`,
      });
      const translated = response.text?.trim() || text;
      setText(translated);
      setLastAudioBlob(null);
      setAudioUrl(null);
    } catch (error) {
      console.error('Translation error:', error);
    } finally {
      setIsTranslating(false);
    }
  };

  const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;
  const estimatedSeconds = Math.ceil(wordCount / 2.5);

  return (
    <div className="min-h-screen relative overflow-x-hidden flex flex-col items-center selection:bg-cyan-400 selection:text-slate-950 font-sans text-slate-200">
      {/* Background Mesh */}
      <div className="mesh-bg" />

      {/* Main Container */}
      <div className="w-full max-w-7xl p-4 sm:p-6 lg:p-8 flex flex-col gap-6 relative z-10 flex-1">
        
        {/* Header */}
        <header className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 px-2">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 glass flex items-center justify-center relative group">
              <div className="w-5 h-5 bg-cyan-400 rounded-full animate-pulse shadow-[0_0_20px_rgba(34,211,238,0.6)]" />
              <div className="absolute inset-0 rounded-full border border-cyan-400/30 scale-125 opacity-0 group-hover:opacity-100 transition-all" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                  Vox<span className="text-cyan-400">AI</span>
                </h1>
                <span className="text-[10px] uppercase font-mono px-2 py-0.5 bg-cyan-400/10 border border-cyan-400/30 text-cyan-300 rounded-full">
                  Firebase Sync
                </span>
              </div>
              <p className="text-xs text-slate-400">Multi-Language Speech Studio • Personal Gemini Key Support</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 self-stretch md:self-auto justify-between md:justify-end">
            
            {/* Mode Switcher */}
            <div className="glass p-1 flex gap-1">
              <button 
                onClick={() => { setMode('tts'); stopPlayback(); }}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
                  mode === 'tts' 
                  ? 'bg-cyan-400 text-slate-950 accent-glow shadow-md' 
                  : 'text-slate-400 hover:text-white'
                }`}
              >
                <Volume2 size={14} />
                <span>Text to Speech</span>
              </button>
              <button 
                onClick={() => { setMode('stt'); stopPlayback(); }}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
                  mode === 'stt' 
                  ? 'bg-cyan-400 text-slate-950 accent-glow shadow-md' 
                  : 'text-slate-400 hover:text-white'
                }`}
              >
                <Mic size={14} />
                <span>Speech to Text</span>
              </button>
            </div>

            {/* API Key Config Button */}
            <button
              onClick={() => setShowApiKeyModal(true)}
              className={`glass px-3 py-1.5 text-xs font-semibold rounded-xl flex items-center gap-2 transition-all ${
                userSavedApiKey 
                ? 'border-emerald-400/40 text-emerald-300 bg-emerald-950/20' 
                : 'text-slate-300 hover:border-cyan-400/40'
              }`}
              title="Configure Personal Gemini API Key"
            >
              <Key size={14} className={userSavedApiKey ? "text-emerald-400" : "text-cyan-400"} />
              <span className="hidden sm:inline">{userSavedApiKey ? 'My API Key Active' : 'Set Gemini Key'}</span>
            </button>

            {/* User Auth Section */}
            {currentUser ? (
              <div className="glass p-1 pl-3 pr-1.5 rounded-xl flex items-center gap-2.5 border border-white/10">
                {currentUser.photoURL ? (
                  <img src={currentUser.photoURL} alt="Avatar" className="w-6 h-6 rounded-full border border-white/20" referrerPolicy="no-referrer" />
                ) : (
                  <div className="w-6 h-6 rounded-full bg-cyan-400/20 text-cyan-300 flex items-center justify-center text-[10px] font-bold">
                    {currentUser.displayName ? currentUser.displayName[0] : (currentUser.isAnonymous ? 'G' : 'U')}
                  </div>
                )}
                <span className="text-xs font-medium text-slate-200 max-w-[90px] truncate">
                  {currentUser.displayName || (currentUser.isAnonymous ? 'Guest User' : currentUser.email?.split('@')[0])}
                </span>
                <button
                  onClick={handleSignOut}
                  className="p-1 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-white/5 transition-all"
                  title="Sign Out"
                >
                  <LogOut size={14} />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  onClick={handleGoogleSignIn}
                  className="glass px-3.5 py-1.5 rounded-xl text-xs font-bold text-white hover:bg-white/10 transition-all flex items-center gap-2 border border-cyan-400/30"
                >
                  <LogIn size={14} className="text-cyan-400" />
                  <span>Sign In</span>
                </button>
                <button
                  onClick={handleAnonymousSignIn}
                  className="glass px-2.5 py-1.5 rounded-xl text-xs text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-all"
                  title="Sign in as guest to save preferences"
                >
                  Guest
                </button>
              </div>
            )}

          </div>
        </header>

        {/* Notices */}
        <AnimatePresence>
          {downloadSuccessNotice && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="glass p-3 px-5 border-emerald-400/40 bg-emerald-950/30 text-emerald-200 flex items-center justify-between text-xs rounded-xl"
            >
              <div className="flex items-center gap-2">
                <Check size={16} className="text-emerald-400" />
                <span>{downloadSuccessNotice}</span>
              </div>
              <span className="text-[10px] text-emerald-400/70 uppercase font-mono">Export Complete</span>
            </motion.div>
          )}

          {apiKeySuccessNotice && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="glass p-3 px-5 border-cyan-400/40 bg-cyan-950/30 text-cyan-200 flex items-center justify-between text-xs rounded-xl"
            >
              <div className="flex items-center gap-2">
                <Key size={16} className="text-cyan-400" />
                <span>{apiKeySuccessNotice}</span>
              </div>
              <span className="text-[10px] text-cyan-400/70 uppercase font-mono">Preferences Updated</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Workspace Grid */}
        <main className="grid grid-cols-1 lg:grid-cols-12 gap-6 flex-1">
          
          {/* Left Sidebar: Controls & Voices */}
          <aside className="lg:col-span-4 flex flex-col gap-5 order-2 lg:order-1">
            
            {/* Engine & Voice Profile */}
            <div className="glass-card p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-white/10 pb-3">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                  <Sliders size={15} className="text-cyan-400" />
                  <span>Voice Settings</span>
                </div>
                {mode === 'tts' && (
                  <button 
                    onClick={() => { setUseAIVoice(!useAIVoice); setLastAudioBlob(null); }}
                    className={`text-[10px] font-bold px-2.5 py-1 rounded-full border transition-all ${
                      useAIVoice 
                      ? 'bg-cyan-400/10 border-cyan-400 text-cyan-300' 
                      : 'bg-white/5 border-white/20 text-slate-400'
                    }`}
                  >
                    {useAIVoice ? '✨ AI NEURAL VOICE' : 'OS NATIVE'}
                  </button>
                )}
              </div>

              {mode === 'tts' ? (
                <>
                  {/* Voice Selection */}
                  {useAIVoice ? (
                    <div className="space-y-2">
                      <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                        Gemini Neural Voice Model
                      </label>
                      <div className="grid grid-cols-1 gap-2">
                        {AI_VOICES.map((voice) => (
                          <button
                            key={voice.id}
                            onClick={() => {
                              setSelectedAIVoice(voice.id);
                              setLastAudioBlob(null);
                              setAudioUrl(null);
                            }}
                            className={`p-3 rounded-xl text-left transition-all border flex items-center justify-between ${
                              selectedAIVoice === voice.id
                              ? 'bg-cyan-400/10 border-cyan-400/50 text-white shadow-[0_0_15px_rgba(34,211,238,0.15)]'
                              : 'glass border-transparent text-slate-400 hover:border-white/10 hover:text-slate-200'
                            }`}
                          >
                            <div>
                              <div className="text-xs font-bold text-white flex items-center gap-2">
                                <span>{voice.name}</span>
                                <span className="text-[9px] px-1.5 py-0.2 rounded bg-white/10 text-slate-300">
                                  {voice.gender}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-400 mt-0.5">{voice.description}</div>
                            </div>
                            {selectedAIVoice === voice.id && (
                              <div className="w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                        System Voices ({voices.length})
                      </label>
                      <div className="max-h-48 overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
                        {voices.map((v) => (
                          <button
                            key={v.name}
                            onClick={() => { setSelectedVoice(v); setLastAudioBlob(null); }}
                            className={`w-full text-left p-2.5 rounded-lg border transition-all ${
                              selectedVoice?.name === v.name
                              ? 'bg-cyan-400/10 border-cyan-400/40 text-white'
                              : 'glass border-transparent text-slate-400 hover:border-white/10'
                            }`}
                          >
                            <div className="text-xs font-medium truncate">{v.name.replace(/Google|Microsoft/g, '').trim()}</div>
                            <div className="text-[9px] font-mono text-slate-500">{v.lang}</div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Audio Controls */}
                  <div className="space-y-3 pt-3 border-t border-white/10">
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-slate-400">
                        <span>Speed (Rate)</span>
                        <span className="font-mono text-cyan-300">{rate.toFixed(1)}x</span>
                      </div>
                      <input 
                        type="range" min="0.5" max="2.0" step="0.1" value={rate}
                        onChange={(e) => setRate(parseFloat(e.target.value))}
                        className="w-full accent-cyan-400 h-1.5 bg-slate-800 rounded-full appearance-none cursor-pointer"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-slate-400">
                        <span>Pitch Tuning</span>
                        <span className="font-mono text-cyan-300">{pitch.toFixed(1)}</span>
                      </div>
                      <input 
                        type="range" min="0.5" max="1.8" step="0.1" value={pitch}
                        onChange={(e) => setPitch(parseFloat(e.target.value))}
                        className="w-full accent-cyan-400 h-1.5 bg-slate-800 rounded-full appearance-none cursor-pointer"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-slate-400">
                        <span>Gain / Volume</span>
                        <span className="font-mono text-cyan-300">{Math.round(volume * 100)}%</span>
                      </div>
                      <input 
                        type="range" min="0" max="1" step="0.05" value={volume}
                        onChange={(e) => setVolume(parseFloat(e.target.value))}
                        className="w-full accent-cyan-400 h-1.5 bg-slate-800 rounded-full appearance-none cursor-pointer"
                      />
                    </div>
                  </div>
                </>
              ) : (
                /* STT Control Info */
                <div className="space-y-4">
                  <div className="glass p-4 rounded-xl space-y-3 text-center">
                    <div className={`w-14 h-14 mx-auto rounded-full flex items-center justify-center transition-all ${
                      isRecording 
                      ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40 animate-pulse shadow-[0_0_20px_rgba(244,63,94,0.3)]' 
                      : 'bg-cyan-400/10 text-cyan-400 border border-cyan-400/30'
                    }`}>
                      {isRecording ? <MicOff size={28} /> : <Mic size={28} />}
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-white">
                        {isRecording ? 'Capturing Audio...' : 'Live Microphone Analysis'}
                      </h4>
                      <p className="text-xs text-slate-400 mt-1">
                        {isRecording ? 'Speak clearly into your microphone' : 'Click start to begin streaming voice transcription'}
                      </p>
                    </div>
                    <button
                      onClick={toggleRecording}
                      className={`w-full py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-2 ${
                        isRecording 
                        ? 'bg-rose-500 hover:bg-rose-400 text-white shadow-lg' 
                        : 'bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-extrabold accent-glow'
                      }`}
                    >
                      {isRecording ? <Square size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
                      <span>{isRecording ? 'Stop Recording' : 'Start Speech Input'}</span>
                    </button>
                  </div>

                  <div className="glass p-3 rounded-xl">
                    <label className="text-xs font-semibold text-slate-300 block mb-2">
                      Upload Audio File (.mp3, .wav, .m4a)
                    </label>
                    <label className="border border-dashed border-white/20 hover:border-cyan-400/50 p-4 rounded-lg flex flex-col items-center justify-center gap-2 cursor-pointer transition-all hover:bg-white/5 text-center">
                      <FileAudio size={24} className="text-cyan-400" />
                      <span className="text-xs text-slate-300">Click to transcribe audio file</span>
                      <span className="text-[10px] text-slate-500">Supports MP3, WAV, WebM, OGG</span>
                      <input 
                        type="file" 
                        accept="audio/*" 
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleAudioFileUpload(file);
                        }} 
                        className="hidden" 
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* History Card with Firebase Cloud Sync indicator */}
            <div className="glass-card p-5 flex-1 flex flex-col min-h-[220px]">
              <div className="flex items-center justify-between border-b border-white/10 pb-3 mb-3">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                  <History size={15} className="text-cyan-400" />
                  <span>Recent Transcripts</span>
                </div>
                <div className="flex items-center gap-2">
                  {currentUser && (
                    <span className="text-[9px] text-cyan-400 bg-cyan-400/10 px-1.5 py-0.5 rounded font-mono">
                      Cloud Synced
                    </span>
                  )}
                  {history.length > 0 && (
                    <button
                      onClick={async () => {
                        setHistory([]);
                        localStorage.removeItem('voxai_history');
                        if (currentUser) {
                          try {
                            const historyRef = collection(db, 'users', currentUser.uid, 'history');
                            const snapshot = await getDocs(historyRef);
                            snapshot.forEach((docItem) => deleteDoc(docItem.ref));
                          } catch (e) {
                            console.error("Error clearing history in Firestore:", e);
                          }
                        }
                      }}
                      className="text-[10px] text-slate-500 hover:text-rose-400 transition-colors uppercase font-mono"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2 overflow-y-auto custom-scrollbar flex-1 pr-1 max-h-56">
                {history.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => {
                      setText(item.text);
                      if (item.fileName) setUploadedFile({ name: item.fileName, size: 0 });
                    }}
                    className="p-2.5 rounded-lg glass hover:bg-white/10 cursor-pointer transition-all border border-transparent hover:border-white/10 group"
                  >
                    <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
                      <span className="font-mono text-cyan-400/80">{item.language}</span>
                      <span>{new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <p className="text-xs text-slate-200 line-clamp-2 leading-relaxed group-hover:text-white">
                      {item.text}
                    </p>
                    {item.fileName && (
                      <span className="inline-block mt-1 text-[9px] text-slate-400 font-mono bg-white/5 px-1.5 py-0.5 rounded">
                        📄 {item.fileName}
                      </span>
                    )}
                  </div>
                ))}
                {history.length === 0 && (
                  <div className="h-full flex flex-col items-center justify-center text-slate-500 text-xs py-8">
                    <span>No transcripts yet</span>
                  </div>
                )}
              </div>
            </div>
          </aside>

          {/* Right Main Panel: Editor & Audio Downloader */}
          <div className="lg:col-span-8 flex flex-col gap-6 order-1 lg:order-2">
            
            {/* Primary Glass Editor Container */}
            <div 
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`glass flex-1 p-6 sm:p-8 flex flex-col relative transition-all min-h-[460px] ${
                isDragging ? 'border-cyan-400 ring-2 ring-cyan-400/30 bg-cyan-950/20' : ''
              }`}
            >
              {/* Drag Overlay Notice */}
              {isDragging && (
                <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-md rounded-[24px] z-20 flex flex-col items-center justify-center gap-3 border-2 border-dashed border-cyan-400">
                  <FileUp size={48} className="text-cyan-400 animate-bounce" />
                  <p className="text-lg font-bold text-white">Drop your text file here</p>
                  <p className="text-xs text-slate-400">Supports .txt, .md, .csv, .json, .srt files</p>
                </div>
              )}

              {/* Editor Top Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-4 border-b border-white/10">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Upload Text File Button */}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,.md,.markdown,.json,.csv,.srt,.log,.text"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleTextFileUpload(file);
                    }}
                    className="hidden"
                  />
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/10 transition-all flex items-center gap-2 cursor-pointer"
                  >
                    <Upload size={14} className="text-cyan-400" />
                    <span>Upload Text (.txt)</span>
                  </button>

                  {/* Translate Selector */}
                  <div className="flex items-center glass p-0.5 rounded-lg">
                    <button
                      onClick={translateText}
                      disabled={!text.trim() || isTranslating}
                      className="px-2.5 py-1 text-xs font-semibold text-slate-300 hover:text-white flex items-center gap-1.5 disabled:opacity-40"
                    >
                      {isTranslating ? (
                        <RefreshCcw size={13} className="animate-spin text-cyan-400" />
                      ) : (
                        <Languages size={13} className="text-cyan-400" />
                      )}
                      <span>Translate</span>
                    </button>
                    <div className="w-[1px] h-4 bg-white/10 mx-1" />
                    <select
                      value={targetLang}
                      onChange={(e) => setTargetLang(e.target.value)}
                      className="bg-transparent text-xs font-semibold text-cyan-300 outline-none pr-2 cursor-pointer"
                    >
                      {TARGET_LANGUAGES.map((l) => (
                        <option key={l} value={l} className="bg-slate-900 text-slate-200">
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Uploaded File Badge & Character Stats */}
                <div className="flex items-center gap-3">
                  {uploadedFile && (
                    <div className="flex items-center gap-2 bg-cyan-400/10 border border-cyan-400/30 px-2.5 py-1 rounded-full text-xs text-cyan-300 font-mono">
                      <FileText size={12} />
                      <span className="truncate max-w-[140px]">{uploadedFile.name}</span>
                      <button 
                        onClick={() => setUploadedFile(null)} 
                        className="hover:text-rose-400 ml-1 text-slate-400"
                        title="Remove file reference"
                      >
                        ×
                      </button>
                    </div>
                  )}

                  <div className="text-[11px] font-mono text-slate-400 flex items-center gap-2">
                    <span>{wordCount} words</span>
                    <span>•</span>
                    <span>{text.length} chars</span>
                    <span>•</span>
                    <span className="text-cyan-400/90">~{estimatedSeconds}s audio</span>
                  </div>
                </div>
              </div>

              {/* Sample Text Presets */}
              {!text && (
                <div className="mb-4">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-2">
                    Quick Sample Presets
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {SAMPLE_TEXTS.map((sample) => (
                      <button
                        key={sample.title}
                        onClick={() => {
                          setText(sample.text);
                          setUploadedFile(null);
                        }}
                        className="glass px-3 py-1.5 text-xs text-slate-300 hover:text-white hover:border-cyan-400/40 rounded-lg transition-all"
                      >
                        {sample.title}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Text Area */}
              <textarea
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setLastAudioBlob(null);
                  setAudioUrl(null);
                }}
                placeholder={
                  mode === 'tts'
                    ? "Type, paste, or upload text (.txt, .md) here to convert into professional speech and download as audio..."
                    : "Speak or upload an audio file to transcribe..."
                }
                className="flex-1 w-full bg-transparent border-none outline-none text-base sm:text-lg text-slate-100 leading-relaxed resize-none custom-scrollbar placeholder:text-slate-600 font-light"
              />

              {/* Action Toolbar & Audio Downloader Bar */}
              <div className="mt-auto pt-6 border-t border-white/10 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
                
                {/* Audio Status & Waveform Indicator */}
                <div className="flex items-center gap-4">
                  {isPlaying ? (
                    <div className="flex items-center gap-1.5 h-8 px-3 glass rounded-xl">
                      {[...Array(8)].map((_, i) => (
                        <motion.div
                          key={i}
                          animate={{ height: [6, 24, 10, 28, 8, 20] }}
                          transition={{ repeat: Infinity, duration: 0.7, delay: i * 0.08 }}
                          className="w-1 bg-cyan-400 rounded-full"
                        />
                      ))}
                      <span className="ml-2 text-xs font-mono text-cyan-300">Playing...</span>
                    </div>
                  ) : isSynthesizing ? (
                    <div className="flex items-center gap-2 text-xs text-cyan-300 font-mono glass px-3 py-1.5 rounded-xl">
                      <RefreshCcw size={14} className="animate-spin text-cyan-400" />
                      <span>Synthesizing Neural Audio...</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3">
                      {/* Copy text */}
                      <button
                        onClick={handleCopyText}
                        disabled={!text}
                        className="glass px-2.5 py-1.5 rounded-lg text-slate-400 hover:text-white text-xs flex items-center gap-1.5 transition-all disabled:opacity-30"
                        title="Copy text"
                      >
                        {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                        <span>{copied ? 'Copied' : 'Copy'}</span>
                      </button>

                      {/* Download Text */}
                      <button
                        onClick={handleDownloadText}
                        disabled={!text}
                        className="glass px-2.5 py-1.5 rounded-lg text-slate-400 hover:text-white text-xs flex items-center gap-1.5 transition-all disabled:opacity-30"
                        title="Download as .txt"
                      >
                        <FileText size={13} className="text-cyan-400" />
                        <span>.TXT</span>
                      </button>

                      {/* Clear text */}
                      <button
                        onClick={() => {
                          setText('');
                          setUploadedFile(null);
                          setLastAudioBlob(null);
                          setAudioUrl(null);
                          stopPlayback();
                        }}
                        disabled={!text}
                        className="glass p-2 rounded-lg text-slate-400 hover:text-rose-400 transition-all disabled:opacity-30"
                        title="Clear editor"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  )}
                </div>

                {/* Primary Audio Conversion & Download Controls */}
                <div className="flex flex-wrap items-center gap-3">
                  
                  {/* Format Selector: MP3 or WAV */}
                  <div className="glass p-1 rounded-xl flex items-center gap-1 border border-white/10">
                    <button
                      onClick={() => setExportFormat('mp3')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold font-mono transition-all ${
                        exportFormat === 'mp3' 
                        ? 'bg-cyan-400 text-slate-950 shadow-sm' 
                        : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      MP3
                    </button>
                    <button
                      onClick={() => setExportFormat('wav')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold font-mono transition-all ${
                        exportFormat === 'wav' 
                        ? 'bg-cyan-400 text-slate-950 shadow-sm' 
                        : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      WAV
                    </button>
                  </div>

                  {/* Dedicated "Download Audio" Button */}
                  <button
                    onClick={() => handleDownloadAudio(exportFormat)}
                    disabled={!text.trim() || isExporting || isSynthesizing}
                    className="px-5 py-3 rounded-xl text-xs font-extrabold tracking-wide uppercase flex items-center gap-2 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 transition-all accent-glow disabled:opacity-30 disabled:pointer-events-none shadow-lg active:scale-95 cursor-pointer"
                    title={`Download synthesized audio as ${exportFormat.toUpperCase()}`}
                  >
                    {isExporting ? (
                      <RefreshCcw size={16} className="animate-spin text-slate-950" />
                    ) : (
                      <Download size={16} className="text-slate-950" />
                    )}
                    <span>{isExporting ? 'Generating Audio...' : `Download ${exportFormat.toUpperCase()}`}</span>
                  </button>

                  {/* Play / Listen Button */}
                  {mode === 'tts' && (
                    <button
                      onClick={handlePlayTTS}
                      disabled={!text.trim() || isSynthesizing}
                      className={`px-5 py-3 rounded-xl text-xs font-extrabold tracking-wide uppercase flex items-center gap-2 transition-all shadow-lg active:scale-95 cursor-pointer ${
                        isPlaying
                        ? 'bg-rose-500 hover:bg-rose-400 text-white'
                        : 'bg-white hover:bg-slate-100 text-slate-950 disabled:opacity-30'
                      }`}
                    >
                      {isPlaying ? (
                        <>
                          <Square size={16} fill="currentColor" />
                          <span>Stop</span>
                        </>
                      ) : (
                        <>
                          <Play size={16} fill="currentColor" />
                          <span>Listen</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

              </div>
            </div>

            {/* Bottom Status & Audio Pipeline Information */}
            <div className="glass-card p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-cyan-400/10 border border-cyan-400/20 flex items-center justify-center text-cyan-400">
                  <Radio size={20} />
                </div>
                <div>
                  <div className="text-xs font-bold text-white flex items-center gap-2">
                    <span>Export Audio Pipeline</span>
                    <span className="text-[9px] bg-cyan-400/20 text-cyan-300 px-1.5 py-0.5 rounded font-mono font-bold">
                      {exportFormat.toUpperCase()} Lossless &bull; 48kHz
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {userSavedApiKey 
                      ? 'Using your personal Gemini API key with direct cloud quota.' 
                      : 'Text is synthesized with Gemini Neural TTS and ready for instant audio download.'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 self-end sm:self-auto border-t sm:border-t-0 border-white/5 pt-2 sm:pt-0 w-full sm:w-auto justify-end">
                <div className="text-[10px] font-mono text-slate-500">
                  {currentUser ? (
                    <span className="text-emerald-400">● Auth Synced ({currentUser.email || 'Guest'})</span>
                  ) : (
                    <span>○ Local Session</span>
                  )}
                </div>
              </div>
            </div>

          </div>

        </main>
      </div>

      {/* Personal Gemini API Key Modal */}
      <AnimatePresence>
        {showApiKeyModal && (
          <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="glass p-6 sm:p-8 rounded-2xl w-full max-w-lg border border-white/20 shadow-2xl relative space-y-5"
            >
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-cyan-400/10 border border-cyan-400/30 flex items-center justify-center text-cyan-400">
                    <Key size={20} />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-white">Use Your Own Gemini API Key</h3>
                    <p className="text-xs text-slate-400">Unlimited free tier access directly with Google AI Studio</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowApiKeyModal(false)}
                  className="text-slate-400 hover:text-white p-1 rounded-lg text-lg"
                >
                  ×
                </button>
              </div>

              <div className="space-y-4">
                <div className="glass p-3 rounded-xl border border-cyan-400/20 bg-cyan-950/20 text-xs text-slate-300 space-y-2">
                  <div className="flex items-center gap-2 text-cyan-300 font-semibold">
                    <ShieldCheck size={16} />
                    <span>How it works:</span>
                  </div>
                  <p className="leading-relaxed">
                    You can obtain a 100% free Gemini API key from Google AI Studio. When signed in, your key is securely stored in your personal Firestore profile so you can use VoxAI anywhere.
                  </p>
                  <a 
                    href="https://aistudio.google.com/app/apikey" 
                    target="_blank" 
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-cyan-400 hover:underline font-semibold text-xs pt-1"
                  >
                    <span>Get a free key from Google AI Studio</span>
                    <ExternalLink size={12} />
                  </a>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-300 flex justify-between">
                    <span>Gemini API Key</span>
                    {userSavedApiKey && (
                      <span className="text-emerald-400 font-mono text-[10px]">● Currently Active</span>
                    )}
                  </label>
                  <div className="relative">
                    <input
                      type={showApiKeyText ? 'text' : 'password'}
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder="AIzaSy..."
                      className="w-full bg-slate-900/90 border border-white/15 focus:border-cyan-400 rounded-xl px-4 py-3 text-xs text-white outline-none font-mono pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKeyText(!showApiKeyText)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    >
                      {showApiKeyText ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-white/10">
                {userSavedApiKey ? (
                  <button
                    onClick={() => {
                      setApiKeyInput('');
                      setUserSavedApiKey('');
                      localStorage.removeItem('voxai_custom_api_key');
                      if (currentUser) {
                        setDoc(doc(db, 'users', currentUser.uid), { customGeminiApiKey: '' }, { merge: true });
                      }
                      setShowApiKeyModal(false);
                      setApiKeySuccessNotice('Cleared personal API key');
                      setTimeout(() => setApiKeySuccessNotice(null), 3000);
                    }}
                    className="text-xs text-rose-400 hover:underline"
                  >
                    Remove Saved Key
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex gap-2">
                  <button
                    onClick={() => setShowApiKeyModal(false)}
                    className="px-4 py-2 text-xs text-slate-300 hover:text-white rounded-xl"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSaveApiKey}
                    disabled={isSavingApiKey}
                    className="px-5 py-2.5 rounded-xl text-xs font-bold bg-cyan-400 hover:bg-cyan-300 text-slate-950 flex items-center gap-2 accent-glow cursor-pointer"
                  >
                    <Save size={14} />
                    <span>{isSavingApiKey ? 'Saving...' : 'Save & Apply Key'}</span>
                  </button>
                </div>
              </div>

            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
  );
}
