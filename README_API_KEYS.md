# Chronos AI Agent - API Keys Setup

## 🔑 Required API Keys

Your AI Agent app needs the following API keys to function properly:

### 1. OpenRouter API Key
**Purpose**: Powers the AI chat functionality (deepseek-chat model)
**How to get it**:
- Visit: https://openrouter.ai/
- Sign up for an account
- Go to Keys section
- Create a new API key
- Copy the key (starts with `sk-or-...`)

**Add to**: `/app/backend/.env`
```
OPENROUTER_API_KEY="your-key-here"
```

### 2. Deepgram API Key
**Purpose**: Speech-to-Text (STT) for voice mode
**How to get it**:
- Visit: https://console.deepgram.com/
- Sign up (you get $200 free credit with 45,000 minutes)
- Go to Settings > API Keys
- Create a new API key
- Copy the key

**Add to**: `/app/backend/.env`
```
DEEPGRAM_API_KEY="your-key-here"
```

### 3. ElevenLabs API Key
**Purpose**: Text-to-Speech (TTS) for voice mode
**How to get it**:
- Visit: https://elevenlabs.io/
- Sign up for an account
- Go to Settings > API Keys
- Create a new API key
- Copy the key

**Add to**: `/app/backend/.env`
```
ELEVENLABS_API_KEY="your-key-here"
```

## 📝 Sample License Key

A demo license key has been created for testing:

**License Key**: `DEMO-TEST-ABCD-1234`
**Remaining Time**: 3600 seconds (1 hour)

You can create more license keys by running:
```bash
cd /app/backend
python create_sample_license.py
```

## 🚀 After Adding Keys

1. Add all three API keys to `/app/backend/.env`
2. Restart the backend:
```bash
sudo supervisorctl restart backend
```
3. Open the app and enter the license key: `DEMO-TEST-ABCD-1234`

## ✨ Features

### Text Mode
- Real-time AI chat with streaming responses
- Clean message interface
- Auto-scrolling chat

### Voice Mode
- Speak to the AI using your microphone
- Animated voice wave visualization
- Automatic transcription (Deepgram)
- AI voice responses (ElevenLabs)

### Timer System
- Server-based countdown timer
- Start/Stop AI controls
- Auto-stop when time expires
- State persists across page refreshes

## 🎨 Design

- Futuristic cyber-tactical theme
- Deep void black background (#030303)
- Electric cyan (#00F0FF) and neon purple (#7000FF) accents
- Glassmorphism effects with backdrop blur
- Smooth framer-motion animations
- Mobile-responsive design

## 🔒 Security

- All API keys stored in backend .env (not exposed to frontend)
- License key verification via Firebase/MongoDB
- Server-side timer tracking (prevents client-side manipulation)
- WebSocket authentication

## 📱 Usage Flow

1. **Enter License Key** → Verify access
2. **Start AI** → Begin countdown timer
3. **Choose Mode** → Text or Voice
4. **Interact** → Chat or speak with AI
5. **Stop AI** → Pause timer and save remaining time
