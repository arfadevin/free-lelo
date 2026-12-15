import { X } from 'lucide-react';
import type { ReactNode } from 'react';

export default function Modal({ open, onClose, children, size = 'medium' }: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  size?: 'medium' | 'large';
}) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={`modal-card ${size === 'large' ? 'modal-large' : ''}`} role="dialog" aria-modal="true">
        <button className="icon-button modal-close" aria-label="Close dialog" onClick={onClose}><X size={19} /></button>
        {children}
      </div>
    </div>
  );
}
