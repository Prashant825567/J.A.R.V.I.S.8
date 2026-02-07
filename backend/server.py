from fastapi import FastAPI, APIRouter, WebSocket, WebSocketDisconnect, HTTPException, Depends, UploadFile, File
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
from pathlib import Path
from pydantic import BaseModel, Field, ConfigDict
from typing import List, Optional, AsyncGenerator
import uuid
from datetime import datetime, timezone, timedelta
import json
import httpx
import asyncio
import io
import base64
from contextlib import asynccontextmanager

from deepgram import DeepgramClient
from elevenlabs import ElevenLabs

import firebase_admin
from firebase_admin import credentials, firestore

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

if not firebase_admin._apps:
    cred = credentials.Certificate({
        "type": "service_account",
        "project_id": os.environ.get('FIREBASE_PROJECT_ID', 'jarvis-f61ca'),
        "private_key_id": "dummy",
        "private_key": "-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC7VJTUt9Us8cKj\nMzEfYyjiWA4R4/M2bS1+fWIcPm15j7A0xfxd6UWiL3Hxu9B+3nQ8nGxvcGDNn2sM\nMOlcPDh+l7M=\n-----END PRIVATE KEY-----\n",
        "client_email": "firebase-adminsdk@jarvis-f61ca.iam.gserviceaccount.com",
        "client_id": "dummy",
        "auth_uri": "https://accounts.google.com/o/oauth2/auth",
        "token_uri": "https://oauth2.googleapis.com/token",
        "auth_provider_x509_cert_url": "https://www.googleapis.com/oauth2/v1/certs"
    })
    firebase_admin.initialize_app(cred)

firestore_db = firestore.client()

mongo_url = os.environ['MONGO_URL']
mongo_client = AsyncIOMotorClient(mongo_url)
db = mongo_client[os.environ['DB_NAME']]

deepgram_client = DeepgramClient(os.environ.get('DEEPGRAM_API_KEY', ''))
elevenlabs_client = ElevenLabs(api_key=os.environ.get('ELEVENLABS_API_KEY', ''))

app = FastAPI()
api_router = APIRouter(prefix="/api")

class LicenseVerifyRequest(BaseModel):
    license_key: str

class LicenseVerifyResponse(BaseModel):
    valid: bool
    remaining_time: int
    message: str

class TimerStartRequest(BaseModel):
    license_key: str

class TimerStartResponse(BaseModel):
    success: bool
    remaining_time: int
    server_time: str

class TimerStopRequest(BaseModel):
    license_key: str
    elapsed_time: int

class TimerStopResponse(BaseModel):
    success: bool
    remaining_time: int

class TimerStatusRequest(BaseModel):
    license_key: str

class TimerStatusResponse(BaseModel):
    remaining_time: int
    is_active: bool
    server_time: str

class ChatMessage(BaseModel):
    role: str
    content: str

class ChatRequest(BaseModel):
    license_key: str
    messages: List[ChatMessage]

class TranscribeResponse(BaseModel):
    text: str
    success: bool

class SynthesizeRequest(BaseModel):
    text: str
    license_key: str

class SynthesizeResponse(BaseModel):
    audio_base64: str
    success: bool

@api_router.post("/license/verify", response_model=LicenseVerifyResponse)
async def verify_license(request: LicenseVerifyRequest):
    try:
        license_ref = firestore_db.collection('licenses').document(request.license_key)
        license_doc = license_ref.get()
        
        if not license_doc.exists:
            return LicenseVerifyResponse(
                valid=False,
                remaining_time=0,
                message="Invalid license key"
            )
        
        license_data = license_doc.to_dict()
        
        if not license_data.get("active", False):
            return LicenseVerifyResponse(
                valid=False,
                remaining_time=0,
                message="License key is inactive"
            )
        
        remaining_time = license_data.get("remaining_time", 0)
        
        if remaining_time <= 0:
            return LicenseVerifyResponse(
                valid=False,
                remaining_time=0,
                message="License time expired"
            )
        
        return LicenseVerifyResponse(
            valid=True,
            remaining_time=remaining_time,
            message="License verified successfully"
        )
    
    except Exception as e:
        logging.error(f"Error verifying license: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@api_router.post("/timer/start", response_model=TimerStartResponse)
async def start_timer(request: TimerStartRequest):
    try:
        license_doc = await db.licenses.find_one(
            {"key": request.license_key},
            {"_id": 0}
        )
        
        if not license_doc or not license_doc.get("active"):
            raise HTTPException(status_code=403, detail="Invalid license")
        
        remaining_time = license_doc.get("remaining_time", 0)
        
        if remaining_time <= 0:
            raise HTTPException(status_code=403, detail="No time remaining")
        
        server_time = datetime.now(timezone.utc).isoformat()
        
        await db.licenses.update_one(
            {"key": request.license_key},
            {
                "$set": {
                    "session_start_time": server_time,
                    "is_active": True
                }
            }
        )
        
        return TimerStartResponse(
            success=True,
            remaining_time=remaining_time,
            server_time=server_time
        )
    
    except HTTPException:
        raise
    except Exception as e:
        logging.error(f"Error starting timer: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@api_router.post("/timer/stop", response_model=TimerStopResponse)
async def stop_timer(request: TimerStopRequest):
    try:
        license_doc = await db.licenses.find_one(
            {"key": request.license_key},
            {"_id": 0}
        )
        
        if not license_doc:
            raise HTTPException(status_code=403, detail="Invalid license")
        
        current_remaining = license_doc.get("remaining_time", 0)
        new_remaining = max(0, current_remaining - request.elapsed_time)
        
        await db.licenses.update_one(
            {"key": request.license_key},
            {
                "$set": {
                    "remaining_time": new_remaining,
                    "is_active": False,
                    "session_start_time": None
                }
            }
        )
        
        return TimerStopResponse(
            success=True,
            remaining_time=new_remaining
        )
    
    except HTTPException:
        raise
    except Exception as e:
        logging.error(f"Error stopping timer: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@api_router.post("/timer/status", response_model=TimerStatusResponse)
async def get_timer_status(request: TimerStatusRequest):
    try:
        license_doc = await db.licenses.find_one(
            {"key": request.license_key},
            {"_id": 0}
        )
        
        if not license_doc:
            raise HTTPException(status_code=403, detail="Invalid license")
        
        return TimerStatusResponse(
            remaining_time=license_doc.get("remaining_time", 0),
            is_active=license_doc.get("is_active", False),
            server_time=datetime.now(timezone.utc).isoformat()
        )
    
    except HTTPException:
        raise
    except Exception as e:
        logging.error(f"Error getting timer status: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@api_router.websocket("/chat/stream")
async def chat_stream(websocket: WebSocket):
    await websocket.accept()
    
    try:
        while True:
            data = await websocket.receive_text()
            request_data = json.loads(data)
            
            license_key = request_data.get("license_key")
            messages = request_data.get("messages", [])
            
            license_doc = await db.licenses.find_one(
                {"key": license_key},
                {"_id": 0}
            )
            
            if not license_doc or license_doc.get("remaining_time", 0) <= 0:
                await websocket.send_json({
                    "type": "error",
                    "message": "License expired or invalid"
                })
                continue
            
            openrouter_messages = [
                {"role": msg.get("role"), "content": msg.get("content")}
                for msg in messages
            ]
            
            async with httpx.AsyncClient(timeout=60.0) as client:
                try:
                    async with client.stream(
                        "POST",
                        "https://openrouter.ai/api/v1/chat/completions",
                        headers={
                            "Authorization": f"Bearer {os.environ.get('OPENROUTER_API_KEY', '')}",
                            "Content-Type": "application/json"
                        },
                        json={
                            "model": "deepseek/deepseek-chat",
                            "messages": openrouter_messages,
                            "stream": True
                        }
                    ) as response:
                        if response.status_code != 200:
                            error_text = await response.aread()
                            await websocket.send_json({
                                "type": "error",
                                "message": f"OpenRouter API error: {error_text.decode()}"
                            })
                            continue
                        
                        async for line in response.aiter_lines():
                            if line.startswith("data: "):
                                chunk_data = line[6:]
                                
                                if chunk_data == "[DONE]":
                                    await websocket.send_json({
                                        "type": "done"
                                    })
                                    break
                                
                                try:
                                    chunk_json = json.loads(chunk_data)
                                    
                                    if "choices" in chunk_json and len(chunk_json["choices"]) > 0:
                                        delta = chunk_json["choices"][0].get("delta", {})
                                        content = delta.get("content", "")
                                        
                                        if content:
                                            await websocket.send_json({
                                                "type": "chunk",
                                                "content": content
                                            })
                                
                                except json.JSONDecodeError:
                                    continue
                
                except Exception as e:
                    logging.error(f"OpenRouter streaming error: {e}")
                    await websocket.send_json({
                        "type": "error",
                        "message": str(e)
                    })
    
    except WebSocketDisconnect:
        logging.info("Client disconnected")
    except Exception as e:
        logging.error(f"WebSocket error: {e}")

@api_router.post("/voice/transcribe", response_model=TranscribeResponse)
async def transcribe_audio(audio_file: UploadFile = File(...)):
    try:
        audio_content = await audio_file.read()
        
        transcription = deepgram_client.listen.rest.v("1").transcribe_file(
            {"buffer": audio_content, "mimetype": audio_file.content_type or "audio/webm"},
            {"model": "nova-3", "smart_format": True}
        )
        
        text = ""
        if hasattr(transcription, 'results') and transcription.results:
            if hasattr(transcription.results, 'channels') and transcription.results.channels:
                if len(transcription.results.channels) > 0:
                    alternatives = transcription.results.channels[0].alternatives
                    if alternatives and len(alternatives) > 0:
                        text = alternatives[0].transcript
        
        return TranscribeResponse(
            text=text,
            success=True
        )
    
    except Exception as e:
        logging.error(f"Transcription error: {e}")
        return TranscribeResponse(
            text="",
            success=False
        )

@api_router.post("/voice/synthesize", response_model=SynthesizeResponse)
async def synthesize_speech(request: SynthesizeRequest):
    try:
        license_doc = await db.licenses.find_one(
            {"key": request.license_key},
            {"_id": 0}
        )
        
        if not license_doc or license_doc.get("remaining_time", 0) <= 0:
            raise HTTPException(status_code=403, detail="License expired or invalid")
        
        audio_generator = elevenlabs_client.text_to_speech.convert(
            text=request.text,
            voice_id="21m00Tcm4TlvDq8ikWAM",
            model_id="eleven_multilingual_v2"
        )
        
        audio_data = b""
        for chunk in audio_generator:
            audio_data += chunk
        
        audio_b64 = base64.b64encode(audio_data).decode()
        
        return SynthesizeResponse(
            audio_base64=audio_b64,
            success=True
        )
    
    except HTTPException:
        raise
    except Exception as e:
        logging.error(f"TTS error: {e}")
        raise HTTPException(status_code=500, detail=str(e))

app.include_router(api_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

@app.on_event("shutdown")
async def shutdown_db_client():
    mongo_client.close()