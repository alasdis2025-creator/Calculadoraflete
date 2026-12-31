import './lib/preview.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { listenTaps } from './ui/sound.ts';
import './index.css';
import { App } from './App.tsx';
import { app } from './lib/in-app.ts';
import { enterFromApp } from './lib/session.tsx';
import { keepShell } from './lib/shell-cache.ts';

listenTaps();
const root = createRoot(document.getElementById('root')!), draw = () => root.render(<StrictMode><App /></StrictMode>);
if (app) void enterFromApp().catch(() => {}).then(() => { draw(); setTimeout(() => app!.lista(), 350); }); else draw();
keepShell();
