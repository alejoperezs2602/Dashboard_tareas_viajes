import React, { useState, useEffect, useRef } from 'react';

const pad = (n) => String(n).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);

/**
 * Normaliza texto escrito manualmente a "HH:mm".
 * Acepta: "6", "06", "630", "0630", "6:30", "18.45", "6:30 pm", "6 am".
 * Devuelve null si no es válido.
 */
export function normalizeTimeInput(raw) {
  if (raw === undefined || raw === null) return null;
  let t = String(raw).trim().toLowerCase();
  if (!t) return null;
  const isPM = /p\.?\s*m\.?/.test(t);
  const isAM = /a\.?\s*m\.?/.test(t);
  t = t.replace(/[ap]\.?\s*m\.?/g, '').trim();

  let h, m;
  if (/^\d{1,2}\s*[:.h]\s*\d{1,2}$/.test(t)) {
    const [a, b] = t.split(/\s*[:.h]\s*/);
    h = parseInt(a, 10); m = parseInt(b, 10);
  } else if (/^\d{1,2}$/.test(t)) {
    h = parseInt(t, 10); m = 0;
  } else if (/^\d{3,4}$/.test(t)) {
    h = parseInt(t.slice(0, t.length - 2), 10); m = parseInt(t.slice(-2), 10);
  } else {
    return null;
  }
  if (isPM && h < 12) h += 12;
  if (isAM && h === 12) h = 0;
  if (isNaN(h) || isNaN(m) || h > 23 || m > 59) return null;
  return `${pad(h)}:${pad(m)}`;
}

/**
 * Campo de hora interactivo: se puede escribir manualmente o elegir en un panel.
 * value / onChange trabajan con "HH:mm" o '' (vacío).
 */
export default function TimeField({ label, value, onChange, placeholder = '--:--' }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value || '');
  const [invalid, setInvalid] = useState(false);
  const wrapRef = useRef(null);
  const hourListRef = useRef(null);

  useEffect(() => { setText(value || ''); setInvalid(false); }, [value]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Desplaza la lista de horas hasta la hora seleccionada al abrir
  useEffect(() => {
    if (open && hourListRef.current && value) {
      const h = parseInt(value.split(':')[0], 10);
      const el = hourListRef.current.querySelector(`[data-h="${h}"]`);
      if (el) hourListRef.current.scrollTop = el.offsetTop - 60;
    }
  }, [open, value]);

  const commitText = () => {
    if (!text.trim()) { setInvalid(false); onChange(''); return; }
    const norm = normalizeTimeInput(text);
    if (norm) { setInvalid(false); setText(norm); onChange(norm); }
    else setInvalid(true);
  };

  const curH = value ? parseInt(value.split(':')[0], 10) : null;
  const curM = value ? parseInt(value.split(':')[1], 10) : null;

  const pickHour = (h) => onChange(`${pad(h)}:${pad(curM ?? 0)}`);
  const pickMinute = (m) => { onChange(`${pad(curH ?? 0)}:${pad(m)}`); setOpen(false); };

  const cellBase = 'time-cell w-full py-1.5 rounded-lg text-sm font-bold transition-colors';
  const cellIdle = 'text-slate-300 hover:bg-rose-500/20 hover:text-rose-200';
  const cellActive = 'bg-rose-500 text-white shadow-[0_0_12px_rgba(244,63,94,0.45)]';

  return (
    <div ref={wrapRef} className="relative">
      {label && <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">{label}</label>}
      <div
        className={`flex items-center h-[46px] rounded-xl bg-slate-800/40 border transition-all ${
          invalid ? 'border-amber-400/80' : open ? 'border-rose-400/70' : 'border-white/10'
        }`}
      >
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          className="pl-3 pr-2 h-full flex items-center text-rose-400 hover:text-rose-300"
          title="Abrir selector de hora"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
        </button>
        <input
          type="text"
          inputMode="numeric"
          value={text}
          placeholder={placeholder}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setText(e.target.value); setInvalid(false); }}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { commitText(); setOpen(false); e.currentTarget.blur(); }
            if (e.key === 'Escape') setOpen(false);
          }}
          className="flex-1 min-w-0 h-full bg-transparent text-slate-100 font-bold text-base tracking-wider focus:outline-none"
        />
        {value && (
          <button
            type="button"
            onClick={() => { onChange(''); setText(''); }}
            className="px-3 h-full text-slate-500 hover:text-rose-400"
            title="Borrar"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M6 18L18 6M6 6l12 12"></path></svg>
          </button>
        )}
      </div>
      {invalid && <p className="mt-1 text-[11px] font-semibold text-amber-400">Formato no válido. Ej: 06:30, 1830, 6 pm</p>}

      {open && (
        <div className="time-panel absolute z-50 mt-2 w-64 p-3 rounded-2xl bg-slate-900/95 border border-white/10 shadow-[0_20px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 text-center mb-1.5">Hora</p>
              <div ref={hourListRef} className="relative h-48 overflow-y-auto custom-scrollbar pr-1 space-y-1">
                {HOURS.map(h => (
                  <button key={h} data-h={h} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pickHour(h)}
                    className={`${cellBase} ${curH === h ? cellActive : cellIdle}`}>
                    {pad(h)}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 text-center mb-1.5">Minuto</p>
              <div className="h-48 overflow-y-auto custom-scrollbar pr-1 space-y-1">
                {MINUTES.map(m => (
                  <button key={m} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pickMinute(m)}
                    className={`${cellBase} ${curM === m ? cellActive : cellIdle}`}>
                    {pad(m)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <p className="mt-2 text-[10px] font-semibold text-slate-500 text-center">También puedes escribir la hora (ej. 0630, 18:45)</p>
        </div>
      )}
    </div>
  );
}
