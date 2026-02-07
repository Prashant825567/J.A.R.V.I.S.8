import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import axios from 'axios';
import { Shield, Play, Square, Mic, MessageSquare, Loader2, AlertCircle } from 'lucide-react';
import '@/App.css';

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;
const WS_URL = BACKEND_URL.replace('https://', 'wss://').replace('http://', 'ws://');

function App() {
  const [step, setStep] = useState('license');
  const [licenseKey, setLicenseKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [remainingTime, setRemainingTime] = useState(0);
  const [isAIRunning, setIsAIRunning] = useState(false);
  const [mode, setMode] = useState('text');
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [displayTime, setDisplayTime] = useState(0);
  
  const wsRef = useRef(null);
  const timerRef = useRef(null);
  const sessionStartRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);

  useEffect(() => {
    const savedKey = localStorage.getItem('license_key');
    if (savedKey) {
      verifyAndResume(savedKey);
    }
  }, []);

  useEffect(() => {
    if (isAIRunning) {
      timerRef.current = setInterval(() => {
        setDisplayTime(prev => {
          const newTime = prev - 1;
          if (newTime <= 0) {
            handleStopAI();
            return 0;
          }
          return newTime;
        });
      }, 1000);
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    };
  }, [isAIRunning]);

  const verifyAndResume = async (key) => {
    try {
      setLoading(true);
      const response = await axios.post(`${API}/license/verify`, {
        license_key: key
      });

      if (response.data.valid) {
        setLicenseKey(key);
        setRemainingTime(response.data.remaining_time);
        setDisplayTime(response.data.remaining_time);
        localStorage.setItem('license_key', key);
        setStep('dashboard');
      } else {
        setError(response.data.message);
        localStorage.removeItem('license_key');
      }
    } catch (err) {
      setError('Failed to verify license');
      localStorage.removeItem('license_key');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyLicense = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const response = await axios.post(`${API}/license/verify`, {
        license_key: licenseKey
      });

      if (response.data.valid) {
        setRemainingTime(response.data.remaining_time);
        setDisplayTime(response.data.remaining_time);
        localStorage.setItem('license_key', licenseKey);
        setStep('dashboard');
      } else {
        setError(response.data.message);
      }
    } catch (err) {
      setError('Failed to verify license key');
    } finally {
      setLoading(false);
    }
  };

  const handleStartAI = async () => {
    try {
      setLoading(true);
      const response = await axios.post(`${API}/timer/start`, {
        license_key: licenseKey
      });

      if (response.data.success) {
        setIsAIRunning(true);
        setDisplayTime(response.data.remaining_time);
        sessionStartRef.current = Date.now();
        connectWebSocket();
      }
    } catch (err) {
      setError('Failed to start AI session');
    } finally {
      setLoading(false);
    }
  };

  const handleStopAI = async () => {
    const elapsedSeconds = sessionStartRef.current 
      ? Math.floor((Date.now() - sessionStartRef.current) / 1000)
      : 0;

    try {
      const response = await axios.post(`${API}/timer/stop`, {
        license_key: licenseKey,
        elapsed_time: elapsedSeconds
      });

      if (response.data.success) {
        setRemainingTime(response.data.remaining_time);
        setDisplayTime(response.data.remaining_time);
      }
    } catch (err) {
      console.error('Failed to stop timer:', err);
    }

    setIsAIRunning(false);
    sessionStartRef.current = null;
    
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
  };

  const connectWebSocket = () => {
    if (wsRef.current) return;

    const ws = new WebSocket(`${WS_URL}/api/chat/stream`);
    
    ws.onopen = () => {
      console.log('WebSocket connected');
    };

    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      
      if (data.type === 'chunk') {
        setMessages(prev => {
          const newMessages = [...prev];
          const lastMsg = newMessages[newMessages.length - 1];
          
          if (lastMsg && lastMsg.role === 'assistant' && lastMsg.streaming) {
            lastMsg.content += data.content;
            return [...newMessages];
          } else {
            return [...newMessages, {
              role: 'assistant',
              content: data.content,
              streaming: true
            }];
          }
        });
      } else if (data.type === 'done') {
        setMessages(prev => {
          const newMessages = [...prev];
          const lastMsg = newMessages[newMessages.length - 1];
          if (lastMsg) {
            lastMsg.streaming = false;
          }
          return [...newMessages];
        });
        setIsStreaming(false);
      } else if (data.type === 'error') {
        setError(data.message);
        setIsStreaming(false);
      }
    };

    ws.onerror = (error) => {
      console.error('WebSocket error:', error);
      setError('Connection error');
    };

    ws.onclose = () => {
      console.log('WebSocket closed');
    };

    wsRef.current = ws;
  };

  const handleSendMessage = () => {
    if (!inputText.trim() || !isAIRunning || isStreaming) return;

    const userMessage = { role: 'user', content: inputText };
    setMessages(prev => [...prev, userMessage]);
    setInputText('');
    setIsStreaming(true);

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({
        license_key: licenseKey,
        messages: [...messages, userMessage]
      }));
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream, {
        mimeType: 'audio/webm'
      });
      
      audioChunksRef.current = [];
      
      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };
      
      mediaRecorder.onstop = async () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        await processVoiceInput(audioBlob);
        stream.getTracks().forEach(track => track.stop());
      };
      
      mediaRecorder.start();
      mediaRecorderRef.current = mediaRecorder;
      setIsRecording(true);
    } catch (err) {
      console.error('Failed to start recording:', err);
      setError('Microphone access denied');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  const processVoiceInput = async (audioBlob) => {
    try {
      setLoading(true);
      
      const formData = new FormData();
      formData.append('audio_file', audioBlob, 'recording.webm');
      
      const transcribeResponse = await axios.post(
        `${API}/voice/transcribe`,
        formData,
        {
          headers: { 'Content-Type': 'multipart/form-data' }
        }
      );
      
      if (transcribeResponse.data.success && transcribeResponse.data.text) {
        const userMessage = { role: 'user', content: transcribeResponse.data.text };
        setMessages(prev => [...prev, userMessage]);
        setIsStreaming(true);
        
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({
            license_key: licenseKey,
            messages: [...messages, userMessage]
          }));
        }
      }
    } catch (err) {
      console.error('Voice processing error:', err);
      setError('Failed to process voice input');
    } finally {
      setLoading(false);
    }
  };

  const formatTime = (seconds) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const VoiceWaveAnimation = () => (
    <div className="flex items-center justify-center gap-2 h-32">
      {[...Array(20)].map((_, i) => (
        <motion.div
          key={i}
          className="w-1 bg-gradient-to-t from-cyan-500 to-purple-500 rounded-full"
          animate={{
            height: isRecording ? ['20%', '80%', '20%'] : ['10%', '10%', '10%'],
            opacity: isRecording ? [0.5, 1, 0.5] : [0.3, 0.3, 0.3]
          }}
          transition={{
            duration: 1,
            repeat: Infinity,
            delay: i * 0.05,
            ease: 'easeInOut'
          }}
        />
      ))}
    </div>
  );

  if (step === 'license') {
    return (
      <div className="min-h-screen bg-[#030303] relative flex items-center justify-center p-4">
        <div className="grid-background" />
        <div className="noise-texture" />
        
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          className="w-full max-w-md"
        >
          <div className="glass-card p-8">
            <div className="flex items-center justify-center mb-8">
              <div className="w-20 h-20 rounded-full bg-cyan-500/10 border border-cyan-500/50 flex items-center justify-center glow-border">
                <Shield className="w-10 h-10 text-cyan-400" />
              </div>
            </div>
            
            <h1 className="text-3xl md:text-4xl font-bold text-center mb-2 uppercase tracking-tight text-white">
              Chronos AI
            </h1>
            <p className="text-center text-gray-400 text-sm mb-8 font-mono uppercase tracking-widest">
              Access Control
            </p>
            
            <form onSubmit={handleVerifyLicense} className="space-y-6">
              <div>
                <input
                  type="text"
                  value={licenseKey}
                  onChange={(e) => setLicenseKey(e.target.value.toUpperCase())}
                  placeholder="XXXX-XXXX-XXXX-XXXX"
                  className="w-full bg-black/50 border border-white/10 text-center text-2xl font-mono tracking-[0.5em] text-cyan-400 focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/50 placeholder:text-gray-800 rounded-sm h-16 uppercase focus:outline-none shadow-inner"
                  disabled={loading}
                  data-testid="license-key-input"
                />
              </div>
              
              {error && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="bg-red-500/10 border border-red-500/50 rounded-sm p-4 flex items-center gap-2"
                  data-testid="error-message"
                >
                  <AlertCircle className="w-5 h-5 text-red-400" />
                  <span className="text-red-400 text-sm font-mono">{error}</span>
                </motion.div>
              )}
              
              <button
                type="submit"
                disabled={loading || !licenseKey}
                className="w-full bg-cyan-500/10 text-cyan-400 border border-cyan-500/50 hover:bg-cyan-500/20 hover:shadow-[0_0_20px_rgba(0,240,255,0.3)] disabled:opacity-50 disabled:cursor-not-allowed h-14 rounded-sm font-mono font-bold uppercase tracking-widest backdrop-blur-md flex items-center justify-center gap-2"
                data-testid="verify-license-button"
              >
                {loading ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  'Verify Access'
                )}
              </button>
            </form>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#030303] relative p-4 md:p-8">
      <div className="grid-background" />
      <div className="noise-texture" />
      
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="max-w-6xl mx-auto space-y-6"
      >
        <div className="glass-card p-6 md:p-8">
          <div className="flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="text-center md:text-left">
              <p className="text-xs font-mono uppercase tracking-widest text-gray-500 mb-2">Time Remaining</p>
              <div 
                className={`text-6xl md:text-8xl font-mono font-bold tabular-nums tracking-tighter ${
                  displayTime <= 300 ? 'text-red-400' : 'text-cyan-400'
                }`}
                data-testid="timer-display"
              >
                {formatTime(displayTime)}
              </div>
            </div>
            
            <div className="flex gap-4">
              {!isAIRunning ? (
                <button
                  onClick={handleStartAI}
                  disabled={loading || displayTime <= 0}
                  className="bg-cyan-500/10 text-cyan-400 border border-cyan-500/50 hover:bg-cyan-500/20 hover:shadow-[0_0_20px_rgba(0,240,255,0.3)] disabled:opacity-50 disabled:cursor-not-allowed px-8 py-4 rounded-sm font-mono font-bold uppercase tracking-widest backdrop-blur-md flex items-center gap-2"
                  data-testid="start-ai-button"
                >
                  <Play className="w-5 h-5" />
                  Start AI
                </button>
              ) : (
                <button
                  onClick={handleStopAI}
                  className="bg-red-500/10 text-red-400 border border-red-500/50 hover:bg-red-500/20 hover:shadow-[0_0_20px_rgba(255,42,109,0.3)] px-8 py-4 rounded-sm font-mono font-bold uppercase tracking-widest flex items-center gap-2"
                  data-testid="stop-ai-button"
                >
                  <Square className="w-5 h-5" />
                  Stop AI
                </button>
              )}
            </div>
          </div>
        </div>

        {isAIRunning && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-card p-6"
          >
            <div className="flex items-center justify-center gap-4 mb-6">
              <button
                onClick={() => setMode('text')}
                className={`px-6 py-3 rounded-sm font-mono font-bold uppercase tracking-widest backdrop-blur-md border ${
                  mode === 'text'
                    ? 'bg-cyan-500/10 text-cyan-400 border-cyan-500/50'
                    : 'bg-white/5 text-gray-300 border-white/10'
                }`}
                data-testid="text-mode-button"
              >
                <MessageSquare className="w-5 h-5 inline mr-2" />
                Text
              </button>
              <button
                onClick={() => setMode('voice')}
                className={`px-6 py-3 rounded-sm font-mono font-bold uppercase tracking-widest backdrop-blur-md border ${
                  mode === 'voice'
                    ? 'bg-cyan-500/10 text-cyan-400 border-cyan-500/50'
                    : 'bg-white/5 text-gray-300 border-white/10'
                }`}
                data-testid="voice-mode-button"
              >
                <Mic className="w-5 h-5 inline mr-2" />
                Voice
              </button>
            </div>

            {mode === 'text' ? (
              <div className="space-y-4">
                <div className="h-96 overflow-y-auto scrollbar-hide space-y-4 p-4 bg-black/20 rounded-lg" data-testid="chat-messages">
                  <AnimatePresence>
                    {messages.map((msg, idx) => (
                      <motion.div
                        key={idx}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[80%] p-4 rounded-2xl backdrop-blur-md ${
                            msg.role === 'user'
                              ? 'bg-cyan-500/10 border border-cyan-500/20 text-cyan-100 rounded-tr-sm'
                              : 'bg-white/5 border border-white/10 text-gray-200 rounded-tl-sm shadow-lg'
                          }`}
                          data-testid={`message-${msg.role}`}
                        >
                          {msg.content}
                          {msg.streaming && <span className="typing-cursor" />}
                        </div>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                  {isStreaming && messages.length === 0 && (
                    <div className="flex justify-center">
                      <Loader2 className="w-6 h-6 text-cyan-400 animate-spin" />
                    </div>
                  )}
                </div>
                
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    onKeyPress={(e) => e.key === 'Enter' && handleSendMessage()}
                    placeholder="Type your message..."
                    disabled={isStreaming}
                    className="flex-1 bg-black/50 border border-white/10 text-white px-4 py-3 rounded-sm focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/50 focus:outline-none placeholder:text-gray-600"
                    data-testid="message-input"
                  />
                  <button
                    onClick={handleSendMessage}
                    disabled={!inputText.trim() || isStreaming}
                    className="bg-cyan-500/10 text-cyan-400 border border-cyan-500/50 hover:bg-cyan-500/20 hover:shadow-[0_0_20px_rgba(0,240,255,0.3)] disabled:opacity-50 disabled:cursor-not-allowed px-6 rounded-sm font-mono font-bold uppercase tracking-widest"
                    data-testid="send-message-button"
                  >
                    Send
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                <VoiceWaveAnimation />
                
                <div className="flex justify-center">
                  {!isRecording ? (
                    <button
                      onClick={startRecording}
                      disabled={loading}
                      className="w-20 h-20 rounded-full bg-cyan-500/10 border border-cyan-500/50 hover:bg-cyan-500/20 hover:shadow-[0_0_20px_rgba(0,240,255,0.3)] disabled:opacity-50 flex items-center justify-center"
                      data-testid="start-recording-button"
                    >
                      <Mic className="w-8 h-8 text-cyan-400" />
                    </button>
                  ) : (
                    <button
                      onClick={stopRecording}
                      className="w-20 h-20 rounded-full bg-red-500/10 border border-red-500/50 hover:bg-red-500/20 hover:shadow-[0_0_20px_rgba(255,42,109,0.3)] flex items-center justify-center pulse-glow"
                      data-testid="stop-recording-button"
                    >
                      <Square className="w-8 h-8 text-red-400" />
                    </button>
                  )}
                </div>
                
                <p className="text-center text-gray-400 text-sm font-mono">
                  {isRecording ? 'Recording... Click to stop' : 'Click microphone to speak'}
                </p>
              </div>
            )}
          </motion.div>
        )}
        
        {error && !loading && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="glass-card p-4 bg-red-500/10 border-red-500/50 flex items-center gap-2"
          >
            <AlertCircle className="w-5 h-5 text-red-400" />
            <span className="text-red-400 text-sm font-mono">{error}</span>
          </motion.div>
        )}
      </motion.div>
    </div>
  );
}

export default App;