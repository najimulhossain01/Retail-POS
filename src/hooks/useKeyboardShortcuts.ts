import { useEffect } from 'react';

export interface ShortcutHandlers {
  onF1Help?: () => void;
  onF2Search?: () => void;
  onF3NewBill?: () => void;
  onF4Pay?: () => void;
  onF8Discount?: () => void;
  onF9Print?: () => void;
  onEscape?: () => void;
}

export function useKeyboardShortcuts(handlers: ShortcutHandlers) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Prevent browser default actions for standard POS function keys
      switch (e.key) {
        case 'F1':
          if (handlers.onF1Help) {
            e.preventDefault();
            handlers.onF1Help();
          }
          break;
        case 'F2':
          if (handlers.onF2Search) {
            e.preventDefault();
            handlers.onF2Search();
          }
          break;
        case 'F3':
          if (handlers.onF3NewBill) {
            e.preventDefault();
            handlers.onF3NewBill();
          }
          break;
        case 'F4':
          if (handlers.onF4Pay) {
            e.preventDefault();
            handlers.onF4Pay();
          }
          break;
        case 'F8':
          if (handlers.onF8Discount) {
            e.preventDefault();
            handlers.onF8Discount();
          }
          break;
        case 'F9':
          if (handlers.onF9Print) {
            e.preventDefault();
            handlers.onF9Print();
          }
          break;
        case 'Escape':
          if (handlers.onEscape) {
            handlers.onEscape();
          }
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handlers]);
}

export default useKeyboardShortcuts;
