import React, { useEffect, useRef, useState } from 'react';
import { Camera, Crop, X, RotateCcw } from 'lucide-react';

export interface PixelRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ImageRegionSelectorProps {
  imageUrl: string;
  imgWidth: number;
  imgHeight: number;
  format: string;
  onConfirm: (region: PixelRegion) => void;
  onCancel: () => void;
}

export function ImageRegionSelector({
  imageUrl,
  imgWidth,
  imgHeight,
  format,
  onConfirm,
  onCancel,
}: ImageRegionSelectorProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [crop, setCrop] = useState({ x: 0.15, y: 0.15, width: 0.7, height: 0.7 });
  const [dragging, setDragging] = useState(false);
  const startPtRef = useRef<{ x: number; y: number } | null>(null);

  const pxX = Math.round(crop.x * imgWidth);
  const pxY = Math.round(crop.y * imgHeight);
  const pxW = Math.round(crop.width * imgWidth);
  const pxH = Math.round(crop.height * imgHeight);
  const isValid = pxW >= 16 && pxH >= 16;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      } else if (e.key === 'Enter' && isValid) {
        onConfirm({ x: pxX, y: pxY, width: pxW, height: pxH });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isValid, pxX, pxY, pxW, pxH, onConfirm, onCancel]);

  const toNormalized = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (clientY - r.top) / r.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toNormalized(e.clientX, e.clientY);
    startPtRef.current = pt;
    setDragging(true);
    setCrop({ x: pt.x, y: pt.y, width: 0, height: 0 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !startPtRef.current) return;
    const pt = toNormalized(e.clientX, e.clientY);
    setCrop({
      x: Math.min(startPtRef.current.x, pt.x),
      y: Math.min(startPtRef.current.y, pt.y),
      width: Math.abs(pt.x - startPtRef.current.x),
      height: Math.abs(pt.y - startPtRef.current.y),
    });
  };

  const handlePointerUp = () => {
    if (!dragging) return;
    setDragging(false);
    startPtRef.current = null;
  };

  return (
    <div className="flex-1 flex flex-col gap-3 overflow-hidden">
      <div className="flex items-center justify-between text-xs">
        <div className="flex items-center gap-2 text-cyan-300 font-medium">
          <Crop size={14} />
          <span>Arrastra para seleccionar el recorte (Enter confirma · Esc cancela)</span>
        </div>
        <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
          {pxW} x {pxH} px
        </span>
      </div>

      <div className="flex-1 rounded-2xl border border-slate-800/80 bg-[#05080f] flex items-center justify-center overflow-hidden p-3">
        <div
          ref={stageRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="relative inline-block max-w-full max-h-full cursor-crosshair select-none overflow-hidden rounded-lg"
          style={{ aspectRatio: `${imgWidth} / ${imgHeight}` }}
        >
          <img
            src={imageUrl}
            alt="Seleccion de region"
            draggable={false}
            className="w-full h-full block pointer-events-none"
          />

          {crop.width > 0.004 && crop.height > 0.004 && (
            <div
              className="absolute border-2 border-cyan-400 pointer-events-none"
              style={{
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.width * 100}%`,
                height: `${crop.height * 100}%`,
                boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.72)',
              }}
            >
              <span className="absolute -top-1 -left-1 w-2.5 h-2.5 bg-white border-2 border-cyan-400 rounded-xs" />
              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-white border-2 border-cyan-400 rounded-xs" />
              <span className="absolute -bottom-1 -left-1 w-2.5 h-2.5 bg-white border-2 border-cyan-400 rounded-xs" />
              <span className="absolute -bottom-1 -right-1 w-2.5 h-2.5 bg-white border-2 border-cyan-400 rounded-xs" />

              <div className="absolute -top-7 left-0 px-2 py-0.5 rounded bg-cyan-500 text-slate-950 text-[10px] font-mono font-bold whitespace-nowrap shadow">
                {pxW} x {pxH}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <button
          onClick={() => setCrop({ x: 0, y: 0, width: 1, height: 1 })}
          className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 flex items-center gap-1.5 cursor-pointer"
        >
          <RotateCcw size={12} />
          Todo
        </button>

        <div className="flex items-center gap-2">
          <button
            onClick={onCancel}
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-300 flex items-center gap-1.5 cursor-pointer"
          >
            <X size={14} />
            Cancelar
          </button>
          <button
            disabled={!isValid}
            onClick={() => onConfirm({ x: pxX, y: pxY, width: pxW, height: pxH })}
            className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-xs font-semibold text-slate-950 flex items-center gap-1.5 shadow-lg shadow-cyan-500/20 cursor-pointer"
          >
            <Camera size={14} />
            Guardar ({format.toUpperCase()})
          </button>
        </div>
      </div>
    </div>
  );
}
