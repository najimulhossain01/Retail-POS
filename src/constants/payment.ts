export const PAYMENT_METHODS = [
  { id: 'cash', label: 'Cash', icon: 'Banknote', shortcut: 'F9' },
  { id: 'upi', label: 'UPI / QR', icon: 'QrCode', shortcut: 'F10' },
  { id: 'card', label: 'Debit / Credit Card', icon: 'CreditCard', shortcut: 'F11' },
  { id: 'credit', label: 'Store Credit (Udhaar)', icon: 'BookOpen', shortcut: 'F12' },
] as const;

export const DEFAULT_PAYMENT_MODE = 'cash';
