import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface BoundaryState {
  hasError: boolean;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { hasError: false };

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_err: Error, _info: ErrorInfo) {
    // Keep UI clean without exposing internal details
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-[#08090C] p-6 text-center text-[#F6F7FA]">
          <div className="w-full max-w-sm space-y-4 rounded-[16px] border border-[#222733] bg-[#12151C] p-6">
            <div className="flex items-center justify-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-[#F42A5E]" />
              <span className="font-display text-xl font-bold">TapCast</span>
            </div>
            <p className="text-sm text-[#9CA3B2]">
              Something interrupted the screen. Please reload to continue.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[46px] w-full rounded-[10px] bg-[#F42A5E] text-sm font-semibold text-white hover:bg-[#e11f52]"
            >
              Reload TapCast
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
