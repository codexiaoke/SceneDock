import React from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import { MotionConfig } from 'motion/react';
import '@xyflow/react/dist/style.css';
import './styles/app.css';
import './styles/studio.css';
import { App } from './App.js';
import { StudioProvider } from './studio/state.js';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <ReactFlowProvider>
        <StudioProvider>
          <App />
        </StudioProvider>
      </ReactFlowProvider>
    </MotionConfig>
  </React.StrictMode>,
);
