import React, { useState, useEffect, useRef, useCallback } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import './App.css';
import VoiceAssistanceApp from './components/VoiceAssistanceApp';

function App() {
  return (
    <div className="App">
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<VoiceAssistanceApp />} />
        </Routes>
      </BrowserRouter>
    </div>
  );
}

export default App;