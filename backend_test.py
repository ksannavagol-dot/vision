import requests
import json
import base64
import sys
import asyncio
import websockets
from datetime import datetime
import time

class VoiceAssistanceAPITester:
    def __init__(self, base_url="https://seespeakai.preview.emergentagent.com"):
        self.base_url = base_url
        self.api_url = f"{base_url}/api"
        self.session_id = None
        self.tests_run = 0
        self.tests_passed = 0
        self.failed_tests = []

    def log_test(self, name, success, details=""):
        """Log test results"""
        self.tests_run += 1
        if success:
            self.tests_passed += 1
            print(f"✅ {name} - PASSED")
        else:
            self.failed_tests.append(f"{name}: {details}")
            print(f"❌ {name} - FAILED: {details}")

    def run_test(self, name, method, endpoint, expected_status, data=None, params=None):
        """Run a single API test"""
        url = f"{self.api_url}/{endpoint}"
        headers = {'Content-Type': 'application/json'}
        
        print(f"\n🔍 Testing {name}...")
        print(f"   URL: {url}")
        
        try:
            if method == 'GET':
                response = requests.get(url, headers=headers, params=params, timeout=30)
            elif method == 'POST':
                response = requests.post(url, json=data, headers=headers, timeout=30)
            elif method == 'PUT':
                response = requests.put(url, json=data, headers=headers, timeout=30)

            success = response.status_code == expected_status
            
            if success:
                self.log_test(name, True)
                try:
                    return True, response.json()
                except:
                    return True, response.text
            else:
                error_msg = f"Expected {expected_status}, got {response.status_code}"
                try:
                    error_details = response.json()
                    error_msg += f" - {error_details}"
                except:
                    error_msg += f" - {response.text[:200]}"
                self.log_test(name, False, error_msg)
                return False, {}

        except requests.exceptions.Timeout:
            self.log_test(name, False, "Request timeout (30s)")
            return False, {}
        except Exception as e:
            self.log_test(name, False, f"Exception: {str(e)}")
            return False, {}

    def test_root_endpoint(self):
        """Test root API endpoint"""
        return self.run_test("Root API Endpoint", "GET", "", 200)

    def test_create_session(self):
        """Test session creation"""
        success, response = self.run_test("Create Session", "POST", "session/create", 200)
        if success and 'session_id' in response:
            self.session_id = response['session_id']
            print(f"   Session ID: {self.session_id}")
            return True
        return False

    def test_get_session(self):
        """Test getting session details"""
        if not self.session_id:
            self.log_test("Get Session", False, "No session ID available")
            return False
        
        return self.run_test("Get Session", "GET", f"session/{self.session_id}", 200)

    def test_update_session_settings(self):
        """Test updating session settings"""
        if not self.session_id:
            self.log_test("Update Session Settings", False, "No session ID available")
            return False
        
        settings = {
            "speed": 1.2,
            "volume": 0.8,
            "language": "en-US"
        }
        
        return self.run_test(
            "Update Session Settings", 
            "PUT", 
            f"session/{self.session_id}/settings", 
            200, 
            data=settings
        )

    def test_voice_commands(self):
        """Test various voice commands"""
        if not self.session_id:
            self.log_test("Voice Commands", False, "No session ID available")
            return False

        commands = [
            "start detection",
            "stop detection", 
            "read text",
            "locate bottle",
            "where am i",
            "take me to bus stop",
            "help",
            "exit"
        ]

        all_passed = True
        for command in commands:
            command_data = {
                "audio_text": command,
                "session_id": self.session_id
            }
            
            success, response = self.run_test(
                f"Voice Command: '{command}'",
                "POST",
                "voice/command",
                200,
                data=command_data
            )
            
            if not success:
                all_passed = False
            else:
                print(f"   Response: {response.get('message', 'No message')}")

        return all_passed

    def create_sample_image_base64(self):
        """Create a simple base64 encoded image for testing"""
        # Create a simple 100x100 pixel image data (minimal PNG)
        # This is a minimal valid base64 image for testing
        return "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/2wBDAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwA/8A"

    def test_image_analysis(self):
        """Test image analysis with different types"""
        sample_image = self.create_sample_image_base64()
        
        analysis_types = [
            ("object_detection", None),
            ("text_reading", None),
            ("currency_detection", None),
            ("object_detection", "bottle")  # With target object
        ]

        all_passed = True
        for analysis_type, target_object in analysis_types:
            test_name = f"Image Analysis: {analysis_type}"
            if target_object:
                test_name += f" (target: {target_object})"
            
            request_data = {
                "image_base64": sample_image,
                "analysis_type": analysis_type
            }
            if target_object:
                request_data["target_object"] = target_object

            success, response = self.run_test(
                test_name,
                "POST",
                "analyze/image",
                200,
                data=request_data
            )
            
            if not success:
                all_passed = False
            else:
                print(f"   Analysis result: {response.get('analysis_result', 'No result')[:100]}...")

        return all_passed

    def test_tts_endpoint(self):
        """Test text-to-speech endpoint"""
        tts_data = {
            "text": "Hello, this is a test message",
            "language": "en-US",
            "speed": 1.0
        }
        
        return self.run_test("Text-to-Speech", "POST", "tts/speak", 200, data=tts_data)

    def test_emergency_sos(self):
        """Test emergency SOS functionality"""
        if not self.session_id:
            self.log_test("Emergency SOS", False, "No session ID available")
            return False
        
        return self.run_test(
            "Emergency SOS", 
            "POST", 
            f"emergency/sos?session_id={self.session_id}", 
            200
        )

    def test_location_endpoint(self):
        """Test location services endpoint"""
        return self.run_test("Current Location", "GET", "location/current", 200)

    def test_navigation_route(self):
        """Test navigation route endpoint"""
        return self.run_test(
            "Navigation Route", 
            "POST", 
            "navigation/route?destination=bus stop", 
            200
        )

    async def test_websocket_connection(self):
        """Test WebSocket connection"""
        if not self.session_id:
            print("❌ WebSocket Test - FAILED: No session ID available")
            return False

        try:
            # Convert HTTPS to WSS for WebSocket
            ws_url = f"{self.base_url.replace('https', 'wss')}/api/ws/{self.session_id}"
            print(f"\n🔍 Testing WebSocket Connection...")
            print(f"   URL: {ws_url}")
            
            async with websockets.connect(ws_url, timeout=10) as websocket:
                print("✅ WebSocket Connection - PASSED")
                
                # Test sending a voice command via WebSocket
                command_message = {
                    "type": "voice_command",
                    "command": "start detection"
                }
                
                await websocket.send(json.dumps(command_message))
                print("✅ WebSocket Send Command - PASSED")
                
                # Wait for response
                try:
                    response = await asyncio.wait_for(websocket.recv(), timeout=5)
                    response_data = json.loads(response)
                    print(f"✅ WebSocket Receive Response - PASSED")
                    print(f"   Response: {response_data}")
                    return True
                except asyncio.TimeoutError:
                    print("⚠️  WebSocket Response - TIMEOUT (but connection works)")
                    return True
                    
        except Exception as e:
            print(f"❌ WebSocket Test - FAILED: {str(e)}")
            return False

    def run_all_tests(self):
        """Run all API tests"""
        print("🚀 Starting Voice Assistance API Tests")
        print(f"   Base URL: {self.base_url}")
        print("=" * 60)

        # Test basic connectivity
        self.test_root_endpoint()
        
        # Test session management
        self.test_create_session()
        self.test_get_session()
        self.test_update_session_settings()
        
        # Test voice command processing
        self.test_voice_commands()
        
        # Test image analysis (core feature)
        self.test_image_analysis()
        
        # Test other endpoints
        self.test_tts_endpoint()
        self.test_emergency_sos()
        self.test_location_endpoint()
        self.test_navigation_route()
        
        # Test WebSocket connection
        try:
            asyncio.run(self.test_websocket_connection())
        except Exception as e:
            print(f"❌ WebSocket Test - FAILED: {str(e)}")

        # Print summary
        print("\n" + "=" * 60)
        print("📊 TEST SUMMARY")
        print(f"   Total Tests: {self.tests_run}")
        print(f"   Passed: {self.tests_passed}")
        print(f"   Failed: {len(self.failed_tests)}")
        
        if self.failed_tests:
            print("\n❌ FAILED TESTS:")
            for failed_test in self.failed_tests:
                print(f"   • {failed_test}")
        
        success_rate = (self.tests_passed / self.tests_run * 100) if self.tests_run > 0 else 0
        print(f"\n   Success Rate: {success_rate:.1f}%")
        
        return len(self.failed_tests) == 0

def main():
    """Main test execution"""
    tester = VoiceAssistanceAPITester()
    
    try:
        success = tester.run_all_tests()
        return 0 if success else 1
    except KeyboardInterrupt:
        print("\n\n⚠️  Tests interrupted by user")
        return 1
    except Exception as e:
        print(f"\n\n💥 Unexpected error: {str(e)}")
        return 1

if __name__ == "__main__":
    sys.exit(main())