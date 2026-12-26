import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

interface State {
  hasError: boolean;
  message: string;
}

export class MobileErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || "Невідома помилка інтерфейсу",
    };
  }

  componentDidCatch(error: Error): void {
    console.error("[MobileErrorBoundary]", error);
  }

  render(): React.ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="min-h-screen w-full bg-black text-white flex flex-col items-center justify-center p-6 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
          <AlertTriangle className="w-7 h-7" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-lg font-black">Щось пішло не так</h1>
          <p className="text-xs text-zinc-400 max-w-xs break-words">{this.state.message}</p>
        </div>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-5 py-2.5 rounded-2xl bg-rose-600 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          Перезавантажити
        </button>
      </div>
    );
  }
}
