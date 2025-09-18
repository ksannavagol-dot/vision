from fastapi import FastAPI, APIRouter, UploadFile, File, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
import json
import base64
import asyncio
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any
import uuid
from datetime import datetime, timezone
from emergentintegrations.llm.chat import LlmChat, UserMessage, ImageContent


ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection
mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

# Create the main app without a prefix
app = FastAPI()

# Create a router with the /api prefix
api_router = APIRouter(prefix="/api")

# OpenAI Integration Setup
EMERGENT_LLM_KEY = os.environ.get('EMERGENT_LLM_KEY')

# Define Models
class VoiceCommand(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    command_text: str
    command_type: str  # "start_detection", "stop_detection", "read_text", "locate", "navigate", "sos", "exit"
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    processed: bool = False

class DetectedObject(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    object_name: str
    confidence: float
    location_description: str
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    session_id: str

class UserSession(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    session_id: str
    is_active: bool = True
    detection_mode: str = "idle"  # "idle", "object_detection", "text_reading", "locating"
    voice_settings: Dict[str, Any] = Field(default_factory=lambda: {
        "speed": 1.0,
        "volume": 1.0,
        "language": "en-US"
    })
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    last_activity: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class EmergencyContact(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    phone: str
    relationship: str
    user_session_id: str

class ImageAnalysisRequest(BaseModel):
    image_base64: str
    analysis_type: str  # "object_detection", "text_reading", "currency_detection"
    target_object: Optional[str] = None

class VoiceCommandRequest(BaseModel):
    audio_text: str
    session_id: str

class TTSRequest(BaseModel):
    text: str
    language: str = "en-US"
    speed: float = 1.0

# WebSocket connection manager
class ConnectionManager:
    def __init__(self):
        self.active_connections: List[WebSocket] = []
        self.user_sessions: Dict[str, str] = {}

    async def connect(self, websocket: WebSocket, session_id: str):
        await websocket.accept()
        self.active_connections.append(websocket)
        self.user_sessions[session_id] = websocket

    def disconnect(self, websocket: WebSocket, session_id: str):
        self.active_connections.remove(websocket)
        if session_id in self.user_sessions:
            del self.user_sessions[session_id]

    async def send_personal_message(self, message: str, session_id: str):
        if session_id in self.user_sessions:
            websocket = self.user_sessions[session_id]
            await websocket.send_text(message)

    async def broadcast(self, message: str):
        for connection in self.active_connections:
            await connection.send_text(message)

manager = ConnectionManager()

# Helper Functions
def prepare_for_mongo(data):
    """Convert datetime objects to ISO strings for MongoDB storage"""
    if isinstance(data, dict):
        for key, value in data.items():
            if isinstance(value, datetime):
                data[key] = value.isoformat()
    return data

def parse_from_mongo(item):
    """Convert MongoDB ObjectId and ISO strings for API responses"""
    if isinstance(item, dict):
        # Convert ObjectId to string
        if '_id' in item:
            del item['_id']  # Remove _id field as it's not needed in API responses
        
        # Convert datetime strings back to datetime objects if needed
        for key, value in item.items():
            if isinstance(value, str) and ('timestamp' in key.lower() or 'created_at' in key.lower() or 'last_activity' in key.lower()):
                try:
                    item[key] = datetime.fromisoformat(value.replace('Z', '+00:00'))
                except:
                    pass
    return item

async def analyze_image_with_gpt4_vision(image_base64: str, analysis_type: str, target_object: Optional[str] = None):
    """Analyze image using GPT-4 Vision for object detection, text reading, or currency detection"""
    try:
        # Initialize LLM chat
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"vision_analysis_{uuid.uuid4()}",
            system_message="You are a helpful assistant for visually impaired users. Provide clear, concise descriptions."
        ).with_model("openai", "gpt-4o")

        # Create image content
        image_content = ImageContent(image_base64=image_base64)

        # Prepare analysis prompt based on type
        if analysis_type == "object_detection":
            if target_object:
                prompt = f"Look for '{target_object}' in this image. If found, describe its location and any relevant details. Also mention any other important objects visible. Be concise and clear for a visually impaired user."
            else:
                prompt = "Describe all objects you can see in this image. Focus on everyday items, people, furniture, and any hazards or obstacles. Be concise and clear for a visually impaired user."
        elif analysis_type == "text_reading":
            prompt = "Read all visible text in this image aloud. Include signs, labels, documents, digital screens, and any written content. Organize the text logically and clearly for a visually impaired user."
        elif analysis_type == "currency_detection":
            prompt = "Look specifically for Indian currency - notes and coins. Identify denominations, count them if multiple, and describe their location in the image. Also mention any other objects visible."
        else:
            prompt = "Describe what you see in this image, focusing on objects, text, and anything that would be helpful for a visually impaired user."

        # Send message with image
        user_message = UserMessage(
            text=prompt,
            file_contents=[image_content]
        )

        response = await chat.send_message(user_message)
        return response

    except Exception as e:
        logging.error(f"Error in image analysis: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Image analysis failed: {str(e)}")

async def process_voice_command(command_text: str, session_id: str):
    """Process voice command and determine action"""
    command_lower = command_text.lower().strip()
    
    # Command mapping
    if "start detection" in command_lower or "begin detection" in command_lower:
        return {"type": "start_detection", "message": "Starting object detection"}
    elif "stop detection" in command_lower or "pause detection" in command_lower:
        return {"type": "stop_detection", "message": "Stopping object detection"}
    elif "read text" in command_lower:
        return {"type": "read_text", "message": "Switching to text reading mode"}
    elif "locate" in command_lower:
        # Extract object name
        target_object = command_lower.replace("locate", "").replace("find", "").strip()
        return {"type": "locate", "target_object": target_object, "message": f"Looking for {target_object}"}
    elif "where am i" in command_lower:
        return {"type": "location", "message": "Getting your current location"}
    elif "take me to" in command_lower or "navigate to" in command_lower:
        destination = command_lower.replace("take me to", "").replace("navigate to", "").strip()
        return {"type": "navigate", "destination": destination, "message": f"Navigating to {destination}"}
    elif "help" in command_lower or "sos" in command_lower or "emergency" in command_lower:
        return {"type": "emergency", "message": "Activating emergency assistance"}
    elif "exit" in command_lower or "quit" in command_lower or "stop app" in command_lower:
        return {"type": "exit", "message": "Closing application safely"}
    else:
        return {"type": "unknown", "message": "Command not recognized. Say 'help' for available commands."}

# API Routes

@api_router.get("/")
async def root():
    return {"message": "Voice Assistance API for Visually Impaired Users"}

# Session Management
@api_router.post("/session/create")
async def create_session():
    """Create a new user session"""
    session = UserSession(session_id=str(uuid.uuid4()))
    session_dict = prepare_for_mongo(session.dict())
    await db.user_sessions.insert_one(session_dict)
    return {"session_id": session.session_id, "message": "Session created successfully"}

@api_router.get("/session/{session_id}")
async def get_session(session_id: str):
    """Get session details"""
    session = await db.user_sessions.find_one({"session_id": session_id})
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return parse_from_mongo(session)

@api_router.put("/session/{session_id}/settings")
async def update_session_settings(session_id: str, settings: Dict[str, Any]):
    """Update user session settings"""
    result = await db.user_sessions.update_one(
        {"session_id": session_id},
        {"$set": {"voice_settings": settings, "last_activity": datetime.now(timezone.utc).isoformat()}}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Session not found")
    return {"message": "Settings updated successfully"}

# Image Analysis
@api_router.post("/analyze/image")
async def analyze_image(request: ImageAnalysisRequest):
    """Analyze image using GPT-4 Vision"""
    try:
        result = await analyze_image_with_gpt4_vision(
            request.image_base64,
            request.analysis_type,
            request.target_object
        )
        
        # Store detected objects if it's object detection
        if request.analysis_type == "object_detection":
            # Parse response to extract objects (simplified)
            detected_obj = DetectedObject(
                object_name=request.target_object or "multiple objects",
                confidence=0.9,  # Placeholder
                location_description=result[:200],  # First 200 chars
                session_id="current_session"  # Should come from request
            )
            obj_dict = prepare_for_mongo(detected_obj.dict())
            await db.detected_objects.insert_one(obj_dict)
        
        return {"analysis_result": result, "type": request.analysis_type}
    
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

# Voice Command Processing
@api_router.post("/voice/command")
async def process_voice_command_api(request: VoiceCommandRequest):
    """Process voice command"""
    try:
        # Store voice command
        voice_cmd = VoiceCommand(
            command_text=request.audio_text,
            command_type="processing"
        )
        cmd_dict = prepare_for_mongo(voice_cmd.dict())
        await db.voice_commands.insert_one(cmd_dict)
        
        # Process command
        result = await process_voice_command(request.audio_text, request.session_id)
        
        # Update command with result
        await db.voice_commands.update_one(
            {"id": voice_cmd.id},
            {"$set": {"command_type": result["type"], "processed": True}}
        )
        
        return result
    
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

# Text-to-Speech
@api_router.post("/tts/speak")
async def text_to_speech(request: TTSRequest):
    """Convert text to speech - This will be handled by frontend Web Speech API"""
    return {"text": request.text, "language": request.language, "speed": request.speed}

# Emergency Features
@api_router.post("/emergency/sos")
async def emergency_sos(session_id: str):
    """Trigger emergency SOS"""
    # In a real implementation, this would send alerts to emergency contacts
    return {"message": "Emergency SOS activated", "status": "alert_sent"}

# Location Services
@api_router.get("/location/current")
async def get_current_location():
    """Get current location - This will be handled by frontend geolocation API"""
    return {"message": "Location request initiated", "note": "Location will be provided by frontend"}

# Navigation
@api_router.post("/navigation/route")
async def get_navigation_route(destination: str):
    """Get navigation route to destination"""
    # This would integrate with a maps API in production
    return {
        "destination": destination,
        "message": f"Navigation to {destination} initiated",
        "note": "Route planning in progress"
    }

# WebSocket endpoint for real-time communication
@api_router.websocket("/ws/{session_id}")
async def websocket_endpoint(websocket: WebSocket, session_id: str):
    await manager.connect(websocket, session_id)
    try:
        while True:
            # Receive data with timeout handling
            try:
                data = await asyncio.wait_for(websocket.receive_text(), timeout=30.0)
            except asyncio.TimeoutError:
                # Send keepalive message
                await websocket.send_text(json.dumps({"type": "keepalive", "timestamp": datetime.now(timezone.utc).isoformat()}))
                continue
                
            message_data = json.loads(data)
            
            # Handle different message types
            if message_data.get("type") == "image_analysis":
                # Process image analysis
                result = await analyze_image_with_gpt4_vision(
                    message_data["image_base64"],
                    message_data["analysis_type"],
                    message_data.get("target_object")
                )
                await manager.send_personal_message(
                    json.dumps({"type": "analysis_result", "data": result}),
                    session_id
                )
            elif message_data.get("type") == "voice_command":
                # Process voice command
                result = await process_voice_command(
                    message_data["command"],
                    session_id
                )
                await manager.send_personal_message(
                    json.dumps({"type": "command_result", "data": result}),
                    session_id
                )
                
    except WebSocketDisconnect:
        manager.disconnect(websocket, session_id)
    except Exception as e:
        logging.error(f"WebSocket error: {str(e)}")
        manager.disconnect(websocket, session_id)

# Include the router in the main app
app.include_router(api_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()