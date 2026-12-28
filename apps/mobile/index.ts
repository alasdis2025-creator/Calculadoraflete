// Primero la tarea: tiene que estar definida aunque la app arranque sin pantalla.
import './src/platform/tracking.ts';
import { registerRootComponent } from 'expo';
import { App } from './src/ui/App.tsx';

registerRootComponent(App);
