import React, { useState, useEffect, useRef, useCallback } from 'react';
import axios from 'axios';
import { Camera, Mic, MicOff, Volume2, Settings, AlertTriangle, Navigation, Eye, FileText } from 'lucide-react';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Badge } from './ui/badge';
import { Alert, AlertDescription } from './ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { Slider } from './ui/slider';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const VoiceAssistanceApp = () => {
  // State management
  const [sessionId, setSessionId] = useState(null);
  const [isListening, setIsListening] = useState(false);
  const [detectionMode, setDetectionMode] = useState('idle');
  const [currentCommand, setCurrentCommand] = useState('');
  const [lastDetection, setLastDetection] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [voiceSettings, setVoiceSettings] = useState({
    speed: 1,
    volume: 1,
    language: 'en-US'
  });
  const [emergencyMode, setEmergencyMode] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('disconnected');
  const [detectedObjects, setDetectedObjects] = useState([]);
  const [currentLocation, setCurrentLocation] = useState('');

  // Refs
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const recognitionRef = useRef(null);
  const wsRef = useRef(null);
  const speechSynthesisRef = useRef(null);
  const detectionIntervalRef = useRef(null);

  // Initialize session and WebSocket connection
  useEffect(() => {
    initializeSession();
    return () => {
      cleanup();
    };
  }, []);

  const initializeSession = async () => {
    try {
      const response = await axios.post(`${API}/session/create`);
      const newSessionId = response.data.session_id;
      setSessionId(newSessionId);
      connectWebSocket(newSessionId);
      setupCamera();
      setupSpeechRecognition();
      
      // Provide voice guidance after initialization
      provideVoiceGuidance();
    } catch (error) {
      console.error('Failed to initialize session:', error);
      speak('Failed to initialize voice assistance. Please refresh the page.');
    }
  };

  const connectWebSocket = (sessionId) => {
    const wsUrl = `${BACKEND_URL.replace('https', 'wss').replace('http', 'ws')}/api/ws/${sessionId}`;
    wsRef.current = new WebSocket(wsUrl);

    wsRef.current.onopen = () => {
      setConnectionStatus('connected');
      speak('Voice assistance connected and ready.');
    };

    wsRef.current.onmessage = (event) => {
      const data = JSON.parse(event.data);
      handleWebSocketMessage(data);
    };

    wsRef.current.onclose = () => {
      setConnectionStatus('disconnected');
      // Attempt to reconnect after 3 seconds
      setTimeout(() => {
        if (sessionId) {
          connectWebSocket(sessionId);
        }
      }, 3000);
    };

    wsRef.current.onerror = (error) => {
      console.error('WebSocket error:', error);
      setConnectionStatus('error');
    };
  };

  const handleWebSocketMessage = (data) => {
    if (data.type === 'analysis_result') {
      handleAnalysisResult(data.data);
    } else if (data.type === 'command_result') {
      handleCommandResult(data.data);
    }
  };

  const setupCamera = async () => {
    try {
      // Check if we're in a testing environment or if camera is available
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        console.warn('Camera not available in this environment');
        speak('Camera not available. Voice commands will still work for testing.');
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { 
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: 'environment' // Use back camera on mobile
        }
      });
      
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
        speak('Camera connected successfully.');
      }
    } catch (error) {
      console.warn('Camera access not available:', error);
      // Don't speak error in testing environment - just silently continue
      if (error.name !== 'NotFoundError') {
        speak('Camera access not available. Voice commands will still work.');
      }
      // Show a demo image instead
      showDemoImage();
    }
  };

  const showDemoImage = () => {
    if (videoRef.current) {
      // Create a colored canvas as demo
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      const ctx = canvas.getContext('2d');
      
      // Create a gradient background
      const gradient = ctx.createLinearGradient(0, 0, 640, 480);
      gradient.addColorStop(0, '#1e293b');
      gradient.addColorStop(1, '#334155');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 640, 480);
      
      // Add text
      ctx.fillStyle = '#ffffff';
      ctx.font = '24px Inter';
      ctx.textAlign = 'center';
      ctx.fillText('Demo Mode - Voice Commands Active', 320, 220);
      ctx.font = '16px Inter';
      ctx.fillText('Say "Start detection" to begin', 320, 260);
      
      // Convert canvas to video-like stream
      const stream = canvas.captureStream(1);
      videoRef.current.srcObject = stream;
      videoRef.current.play();
    }
  };

  const setupSpeechRecognition = () => {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
      console.warn('Speech recognition not supported in this browser.');
      // For demo purposes, create a mock recognition system
      setupMockVoiceRecognition();
      return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    recognitionRef.current = new SpeechRecognition();
    
    recognitionRef.current.continuous = true;
    recognitionRef.current.interimResults = true;
    recognitionRef.current.lang = voiceSettings.language;

    recognitionRef.current.onstart = () => {
      console.log('Voice recognition started');
      speak('Voice recognition is now active. Say a command.');
    };

    recognitionRef.current.onresult = (event) => {
      let finalTranscript = '';
      let interimTranscript = '';
      
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          finalTranscript += event.results[i][0].transcript;
        } else {
          interimTranscript += event.results[i][0].transcript;
        }
      }
      
      // Show interim results
      if (interimTranscript) {
        setCurrentCommand(`Listening: ${interimTranscript}`);
      }
      
      if (finalTranscript) {
        setCurrentCommand(finalTranscript);
        console.log('Voice command received:', finalTranscript);
        processVoiceCommand(finalTranscript);
      }
    };

    recognitionRef.current.onerror = (event) => {
      console.warn('Speech recognition error:', event.error);
      if (event.error === 'no-speech') {
        speak('No speech detected. Please speak louder or try again.');
        // Restart recognition after a brief pause
        setTimeout(() => {
          if (isListening) startListening();
        }, 2000);
      } else if (event.error === 'network') {
        speak('Network error. Please check your connection.');
      } else {
        speak('Voice recognition error. Please try again.');
      }
    };

    recognitionRef.current.onend = () => {
      console.log('Voice recognition ended');
      if (isListening) {
        // Restart recognition if it should still be listening
        setTimeout(() => {
          if (isListening) {
            startListening();
          }
        }, 500);
      }
    };
  };

  const setupMockVoiceRecognition = () => {
    // For testing environments, create a mock recognition system
    recognitionRef.current = {
      start: () => {
        console.log('Mock voice recognition started');
        speak('Demo mode: Voice recognition simulated. Click buttons to test commands.');
      },
      stop: () => {
        console.log('Mock voice recognition stopped');
      }
    };
  };

  const speak = useCallback((text, options = {}) => {
    if ('speechSynthesis' in window) {
      // Cancel any ongoing speech first
      speechSynthesis.cancel();
      
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = options.speed || voiceSettings.speed;
      utterance.volume = options.volume || voiceSettings.volume;
      utterance.lang = options.language || voiceSettings.language;
      
      // Wait for voices to load if they haven't already
      const loadVoices = () => {
        const voices = speechSynthesis.getVoices();
        if (voices.length > 0) {
          // Try to use a more natural voice
          const preferredVoice = voices.find(voice => 
            voice.lang.startsWith(voiceSettings.language.split('-')[0]) && 
            (voice.name.includes('Google') || voice.name.includes('Microsoft') || voice.name.includes('Enhanced'))
          ) || voices.find(voice => voice.lang.startsWith(voiceSettings.language.split('-')[0]));
          
          if (preferredVoice) {
            utterance.voice = preferredVoice;
          }
        }
        
        utterance.onstart = () => {
          console.log('TTS started:', text);
        };
        
        utterance.onend = () => {
          console.log('TTS finished:', text);
        };
        
        utterance.onerror = (event) => {
          console.error('TTS error:', event.error);
        };
        
        speechSynthesis.speak(utterance);
      };

      if (speechSynthesis.getVoices().length === 0) {
        speechSynthesis.addEventListener('voiceschanged', loadVoices, { once: true });
      } else {
        loadVoices();
      }
    } else {
      console.warn('Speech synthesis not supported');
      // Show visual feedback if speech synthesis is not available
      alert(text);
    }
  }, [voiceSettings]);

  // Enhanced voice guidance for first-time users
  const provideVoiceGuidance = useCallback(() => {
    const welcomeMessage = `Welcome to Voice Assistant for Visual Independence. 
    You can control this app entirely with your voice. 
    Say "Start Listening" to activate voice commands, or click the green button. 
    Available commands include: Start detection, Read text, Locate objects, Where am I, Take me to destination, Help for emergency, and Exit. 
    You can also adjust voice speed and volume by saying "Settings" or use the controls panel.`;
    
    setTimeout(() => {
      speak(welcomeMessage);
    }, 2000);
  }, [speak]);

  const startListening = () => {
    if (recognitionRef.current && !isListening) {
      setIsListening(true);
      recognitionRef.current.start();
      speak('Listening for voice commands.');
    }
  };

  const stopListening = () => {
    if (recognitionRef.current && isListening) {
      setIsListening(false);
      recognitionRef.current.stop();
      speak('Voice recognition stopped.');
    }
  };

  const processVoiceCommand = async (command) => {
    const lowerCommand = command.toLowerCase().trim();
    
    // Handle settings commands directly
    if (lowerCommand.includes('settings') || lowerCommand.includes('preferences')) {
      speak('Settings mode. Say speed up, slow down, louder, quieter, or change language to Hindi, Tamil, Telugu, Bengali, or English.');
      return;
    }
    
    if (lowerCommand.includes('speed up') || lowerCommand.includes('faster')) {
      const newSpeed = Math.min(voiceSettings.speed + 0.2, 2);
      updateVoiceSettings({...voiceSettings, speed: newSpeed});
      speak(`Speech speed increased to ${newSpeed.toFixed(1)}`);
      return;
    }
    
    if (lowerCommand.includes('slow down') || lowerCommand.includes('slower')) {
      const newSpeed = Math.max(voiceSettings.speed - 0.2, 0.5);
      updateVoiceSettings({...voiceSettings, speed: newSpeed});
      speak(`Speech speed decreased to ${newSpeed.toFixed(1)}`);
      return;
    }
    
    if (lowerCommand.includes('louder') || lowerCommand.includes('volume up')) {
      const newVolume = Math.min(voiceSettings.volume + 0.2, 1);
      updateVoiceSettings({...voiceSettings, volume: newVolume});
      speak(`Volume increased to ${Math.round(newVolume * 100)} percent`);
      return;
    }
    
    if (lowerCommand.includes('quieter') || lowerCommand.includes('volume down')) {
      const newVolume = Math.max(voiceSettings.volume - 0.2, 0.1);
      updateVoiceSettings({...voiceSettings, volume: newVolume});
      speak(`Volume decreased to ${Math.round(newVolume * 100)} percent`);
      return;
    }
    
    // Language switching
    if (lowerCommand.includes('hindi')) {
      updateVoiceSettings({...voiceSettings, language: 'hi-IN'});
      speak('भाषा हिंदी में बदल दी गई है', {language: 'hi-IN'});
      return;
    }
    
    if (lowerCommand.includes('english')) {
      updateVoiceSettings({...voiceSettings, language: 'en-US'});
      speak('Language changed to English');
      return;
    }
    
    if (lowerCommand.includes('tamil')) {
      updateVoiceSettings({...voiceSettings, language: 'ta-IN'});
      speak('மொழி தமிழில் மாற்றப்பட்டது', {language: 'ta-IN'});
      return;
    }
    
    if (lowerCommand.includes('help') || lowerCommand.includes('commands') || lowerCommand.includes('what can you do')) {
      const helpMessage = `Available voice commands: 
      Start detection - to detect objects around you,
      Stop detection - to pause detection,
      Read text - to read text in front of camera,
      Locate followed by object name - to find specific items,
      Where am I - for location information,
      Take me to followed by destination - for navigation,
      Help or SOS - for emergency assistance,
      Settings - to adjust voice preferences,
      Exit - to close the application.
      You can also say faster, slower, louder, quieter to adjust voice settings.`;
      speak(helpMessage);
      return;
    }
    
    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          type: 'voice_command',
          command: command
        }));
      } else {
        // Fallback to HTTP API
        const response = await axios.post(`${API}/voice/command`, {
          audio_text: command,
          session_id: sessionId
        });
        handleCommandResult(response.data);
      }
    } catch (error) {
      console.error('Failed to process voice command:', error);
      speak('Failed to process command. Please try again.');
    }
  };

  const handleCommandResult = (result) => {
    speak(result.message);
    
    switch (result.type) {
      case 'start_detection':
        startObjectDetection();
        break;
      case 'stop_detection':
        stopObjectDetection();
        break;
      case 'read_text':
        setDetectionMode('text_reading');
        speak('Switching to text reading mode. Point camera at text to read.');
        captureAndAnalyzeImage('text_reading');
        break;
      case 'locate':
        setDetectionMode('locating');
        speak(`Looking for ${result.target_object}. Keep camera steady.`);
        captureAndAnalyzeImage('object_detection', result.target_object);
        break;
      case 'location':
        getCurrentLocation();
        break;
      case 'navigate':
        startNavigation(result.destination);
        break;
      case 'emergency':
        triggerEmergency();
        break;
      case 'exit':
        exitApp();
        break;
      default:
        speak('Command not recognized. Available commands are: Start detection, Stop detection, Read text, Locate object, Where am I, Take me to destination, Help for emergency, or Exit. You can also say Settings to adjust voice preferences.');
    }
  };

  const startObjectDetection = () => {
    setDetectionMode('object_detection');
    if (detectionIntervalRef.current) {
      clearInterval(detectionIntervalRef.current);
    }
    
    // Start continuous object detection every 4 seconds to avoid overwhelming
    detectionIntervalRef.current = setInterval(() => {
      if (detectionMode === 'object_detection') {
        speak('Analyzing surroundings...', {volume: 0.5}); // Quieter feedback
        captureAndAnalyzeImage('object_detection');
      }
    }, 4000);
    
    // Immediate first detection
    setTimeout(() => {
      captureAndAnalyzeImage('object_detection');
    }, 1000);
    
    speak('Object detection started. I will continuously scan your surroundings and announce what I see. Say "stop detection" to pause.');
  };

  const stopObjectDetection = () => {
    setDetectionMode('idle');
    if (detectionIntervalRef.current) {
      clearInterval(detectionIntervalRef.current);
      detectionIntervalRef.current = null;
    }
    speak('Object detection stopped. Say "start detection" to resume, or try other commands like "read text" or "where am I".');
  };

  const captureAndAnalyzeImage = async (analysisType, targetObject = null) => {
    if (!videoRef.current || !canvasRef.current) return;

    setIsAnalyzing(true);
    const canvas = canvasRef.current;
    const video = videoRef.current;
    const context = canvas.getContext('2d');

    // Set canvas size to match video
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    // Draw video frame to canvas
    context.drawImage(video, 0, 0, canvas.width, canvas.height);

    // Convert to base64
    const imageBase64 = canvas.toDataURL('image/jpeg', 0.8).split(',')[1];

    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          type: 'image_analysis',
          image_base64: imageBase64,
          analysis_type: analysisType,
          target_object: targetObject
        }));
      } else {
        // Fallback to HTTP API
        const response = await axios.post(`${API}/analyze/image`, {
          image_base64: imageBase64,
          analysis_type: analysisType,
          target_object: targetObject
        });
        handleAnalysisResult(response.data.analysis_result);
      }
    } catch (error) {
      console.error('Image analysis failed:', error);
      speak('Image analysis failed. Please try again.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAnalysisResult = (result) => {
    setLastDetection(result);
    
    // Add to detected objects list
    const newDetection = {
      id: Date.now(),
      description: result,
      timestamp: new Date().toLocaleTimeString(),
      type: detectionMode
    };
    
    setDetectedObjects(prev => [newDetection, ...prev.slice(0, 9)]); // Keep last 10
    
    // Speak the result
    speak(result);
  };

  const getCurrentLocation = () => {
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const { latitude, longitude } = position.coords;
          setCurrentLocation(`Latitude: ${latitude.toFixed(4)}, Longitude: ${longitude.toFixed(4)}`);
          speak(`Your current location coordinates are: ${latitude.toFixed(2)} latitude, ${longitude.toFixed(2)} longitude.`);
        },
        (error) => {
          console.error('Location access failed:', error);
          speak('Unable to access location. Please check location permissions.');
        }
      );
    } else {
      speak('Location services not available in this browser.');
    }
  };

  const startNavigation = (destination) => {
    speak(`Starting navigation to ${destination}. This feature requires integration with mapping services.`);
    // In a full implementation, this would integrate with Google Maps or similar
  };

  const triggerEmergency = async () => {
    setEmergencyMode(true);
    try {
      await axios.post(`${API}/emergency/sos?session_id=${sessionId}`);
      speak('Emergency SOS activated. Help is being notified.');
    } catch (error) {
      speak('Emergency activation failed. Please call emergency services directly.');
    }
  };

  const exitApp = () => {
    speak('Closing voice assistance app. Thank you for using our service.');
    cleanup();
    // In a mobile app, this would close the app
    setTimeout(() => {
      window.close();
    }, 2000);
  };

  const cleanup = () => {
    if (detectionIntervalRef.current) {
      clearInterval(detectionIntervalRef.current);
    }
    if (recognitionRef.current) {
      recognitionRef.current.stop();
    }
    if (wsRef.current) {
      wsRef.current.close();
    }
    if (videoRef.current && videoRef.current.srcObject) {
      const tracks = videoRef.current.srcObject.getTracks();
      tracks.forEach(track => track.stop());
    }
  };

  const updateVoiceSettings = async (newSettings) => {
    setVoiceSettings(newSettings);
    if (sessionId) {
      try {
        await axios.put(`${API}/session/${sessionId}/settings`, {
          voice_settings: newSettings
        });
      } catch (error) {
        console.error('Failed to update settings:', error);
      }
    }
  };

  const getStatusColor = () => {
    if (emergencyMode) return 'bg-red-500';
    if (detectionMode === 'object_detection') return 'bg-green-500';
    if (detectionMode === 'text_reading') return 'bg-blue-500';
    if (detectionMode === 'locating') return 'bg-yellow-500';
    return 'bg-gray-500';
  };

  const getStatusText = () => {
    if (emergencyMode) return 'EMERGENCY MODE';
    if (detectionMode === 'object_detection') return 'Detecting Objects';
    if (detectionMode === 'text_reading') return 'Reading Text';
    if (detectionMode === 'locating') return 'Locating Object';
    return 'Idle - Say a command';
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 p-4">
      {/* Hidden video and canvas elements */}
      <video ref={videoRef} style={{ display: 'none' }} />
      <canvas ref={canvasRef} style={{ display: 'none' }} />
      
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <Card className="border-2 border-slate-200 shadow-lg">
          <CardHeader className="text-center">
            <CardTitle className="text-3xl font-bold bg-gradient-to-r from-blue-600 to-purple-600 bg-clip-text text-transparent">
              Voice Assistant for Visual Independence
            </CardTitle>
            <div className="flex items-center justify-center gap-4 mt-4">
              <Badge className={`${getStatusColor()} text-white px-4 py-2 text-lg`}>
                {getStatusText()}
              </Badge>
              <Badge variant={connectionStatus === 'connected' ? 'default' : 'destructive'}>
                {connectionStatus === 'connected' ? 'Connected' : 'Disconnected'}
              </Badge>
            </div>
          </CardHeader>
        </Card>

        {/* Main Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Camera View */}
          <Card className="lg:col-span-2 border-2 border-slate-200 shadow-lg">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Camera className="w-5 h-5" />
                Camera View
                {isAnalyzing && <div className="animate-spin rounded-full h-4 w-4 border-2 border-blue-500 border-t-transparent" />}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="relative aspect-video bg-slate-900 rounded-lg overflow-hidden">
                <video 
                  ref={videoRef}
                  className="w-full h-full object-cover"
                  autoPlay
                  playsInline
                  muted
                />
                {!videoRef.current?.srcObject && (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <div className="bg-black/70 text-white px-6 py-4 rounded-lg text-center">
                      <p className="text-lg font-medium">Voice Assistant Active</p>
                      <p className="text-sm opacity-75 mt-2">Camera will activate when available</p>
                      <p className="text-xs opacity-50 mt-2">Say "Start detection" to begin object recognition</p>
                    </div>
                  </div>
                )}
                {isAnalyzing && (
                  <div className="absolute top-4 right-4 bg-blue-500 text-white px-3 py-1 rounded-full text-sm font-medium flex items-center gap-2">
                    <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                    Analyzing...
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Control Panel */}
          <Card className="border-2 border-slate-200 shadow-lg">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Settings className="w-5 h-5" />
                Controls
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Voice Control */}
              <div className="space-y-2">
                <label className="text-sm font-medium">Voice Recognition</label>
                <Button 
                  onClick={isListening ? stopListening : startListening}
                  className={`w-full ${isListening ? 'bg-red-500 hover:bg-red-600' : 'bg-green-500 hover:bg-green-600'}`}
                  size="lg"
                >
                  {isListening ? <MicOff className="w-5 h-5 mr-2" /> : <Mic className="w-5 h-5 mr-2" />}
                  {isListening ? 'Stop Listening' : 'Start Listening'}
                </Button>
              </div>

              {/* Quick Actions */}
              <div className="space-y-2">
                <label className="text-sm font-medium">Quick Actions</label>
                <div className="grid grid-cols-2 gap-2">
                  <Button 
                    onClick={() => processVoiceCommand('start detection')}
                    variant="outline"
                    size="sm"
                  >
                    <Eye className="w-4 h-4 mr-1" />
                    Detect
                  </Button>
                  <Button 
                    onClick={() => processVoiceCommand('read text')}
                    variant="outline"
                    size="sm"
                  >
                    <FileText className="w-4 h-4 mr-1" />
                    Read Text
                  </Button>
                  <Button 
                    onClick={() => processVoiceCommand('where am i')}
                    variant="outline"
                    size="sm"
                  >
                    <Navigation className="w-4 h-4 mr-1" />
                    Location
                  </Button>
                  <Button 
                    onClick={() => processVoiceCommand('help')}
                    variant="destructive"
                    size="sm"
                  >
                    <AlertTriangle className="w-4 h-4 mr-1" />
                    SOS
                  </Button>
                </div>
              </div>

              {/* Voice Settings */}
              <div className="space-y-3">
                <label className="text-sm font-medium">Voice Settings</label>
                
                <div className="space-y-2">
                  <label className="text-xs">Speech Speed: {voiceSettings.speed}</label>
                  <Slider
                    value={[voiceSettings.speed]}
                    onValueChange={([value]) => updateVoiceSettings({...voiceSettings, speed: value})}
                    min={0.5}
                    max={2}
                    step={0.1}
                    className="w-full"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-xs">Volume: {voiceSettings.volume}</label>
                  <Slider
                    value={[voiceSettings.volume]}
                    onValueChange={([value]) => updateVoiceSettings({...voiceSettings, volume: value})}
                    min={0}
                    max={1}
                    step={0.1}
                    className="w-full"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-xs">Language</label>
                  <Select 
                    value={voiceSettings.language} 
                    onValueChange={(value) => updateVoiceSettings({...voiceSettings, language: value})}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="en-US">English (US)</SelectItem>
                      <SelectItem value="hi-IN">Hindi (India)</SelectItem>
                      <SelectItem value="ta-IN">Tamil (India)</SelectItem>
                      <SelectItem value="te-IN">Telugu (India)</SelectItem>
                      <SelectItem value="bn-IN">Bengali (India)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Recent Detections */}
        <Card className="border-2 border-slate-200 shadow-lg">
          <CardHeader>
            <CardTitle>Recent Detections</CardTitle>
          </CardHeader>
          <CardContent>
            {detectedObjects.length === 0 ? (
              <p className="text-slate-500 text-center py-8">No detections yet. Say "Start detection" to begin.</p>
            ) : (
              <div className="space-y-3 max-h-64 overflow-y-auto">
                {detectedObjects.map((detection) => (
                  <div key={detection.id} className="bg-slate-50 p-3 rounded-lg">
                    <div className="flex justify-between items-start mb-2">
                      <Badge variant="outline">{detection.type.replace('_', ' ')}</Badge>
                      <span className="text-xs text-slate-500">{detection.timestamp}</span>
                    </div>
                    <p className="text-sm">{detection.description}</p>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Current Command Display */}
        {currentCommand && (
          <Alert>
            <Volume2 className="h-4 w-4" />
            <AlertDescription>
              Last Command: "{currentCommand}"
            </AlertDescription>
          </Alert>
        )}

        {/* Voice Commands Help */}
        <Card className="border-2 border-slate-200 shadow-lg">
          <CardHeader>
            <CardTitle>Voice Commands</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div>
                <h4 className="font-semibold mb-2">Detection Commands:</h4>
                <ul className="space-y-1 text-slate-600">
                  <li>• "Start detection" - Begin object detection</li>
                  <li>• "Stop detection" - Stop detection</li>
                  <li>• "Read text" - Read visible text</li>
                  <li>• "Locate [object]" - Find specific object</li>
                </ul>
              </div>
              <div>
                <h4 className="font-semibold mb-2">Navigation Commands:</h4>
                <ul className="space-y-1 text-slate-600">
                  <li>• "Where am I?" - Get current location</li>
                  <li>• "Take me to [place]" - Start navigation</li>
                  <li>• "Help" or "SOS" - Emergency assistance</li>
                  <li>• "Exit" - Close application</li>
                </ul>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default VoiceAssistanceApp;