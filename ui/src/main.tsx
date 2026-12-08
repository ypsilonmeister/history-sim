import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles/tokens.css';
import './styles/layout.css';
import './styles/animations.css';
import './styles/incident.css';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
