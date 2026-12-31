import { createRoot } from 'react-dom/client';
import { ControlConsole } from './components/ControlConsole';
import './index.css';

createRoot(document.getElementById('control-root')!).render(<ControlConsole />);
