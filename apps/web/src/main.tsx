import './lib/preview.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { listenTaps } from './ui/sound.ts';
import './index.css';
import { App } from './App.tsx';
import { keepShell } from './lib/shell-cache.ts';

listenTaps();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
keepShell();
