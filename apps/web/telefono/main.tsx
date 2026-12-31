import { createRoot } from 'react-dom/client';
import { App } from '../../mobile/src/ui/App.tsx';
import { vista } from './vista.ts';

// Solo se abre desde Vista móvil, que le pasa la cuenta.
if (vista) createRoot(document.getElementById('app')!).render(<App />); else location.replace('/');
