import React, { useState, useMemo, useEffect, useRef } from 'react';
import { MapContainer, TileLayer, CircleMarker, Popup, useMap } from 'react-leaflet';
import Tilt from 'react-parallax-tilt';
import { SPEED_LIMIT_KMH, DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM, MAP_TILE_URL, MAP_ATTRIBUTION, SPEEDING_MARKER_STYLE, ROUTE_POLYLINE_STYLE } from '../constants/index.js';
import { timeToMs, matchDate } from '../utils/dateUtils.js';
import SearchableSelect from './ui/SearchableSelect.jsx';
import TimeField from './ui/TimeField.jsx';

function MapController({ targetPoint }) {
  const map = useMap();
  useEffect(() => {
    if (targetPoint) {
      map.flyTo(targetPoint, 18, { duration: 1.5 });
    }
  }, [targetPoint, map]);
  return null;
}

const fetchAddress = async (lat, lng) => {
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=16`, {
      headers: {
        'Accept-Language': 'es'
      }
    });
    const data = await res.json();
    if (data && data.address) {
      const { road, suburb, city, town, village, county } = data.address;
      const parts = [road, suburb, city || town || village || county].filter(Boolean);
      return parts.length > 0 ? parts.join(', ') : (data.display_name || 'Ubicación desconocida');
    }
    return 'Ubicación desconocida';
  } catch (err) {
    console.error("Error geocoding:", err);
    return 'Error de conexión';
  }
};

// Convierte "HH:mm" en milisegundos desde medianoche
const hhmmToMs = (val) => (val ? timeToMs(val) : null);

const TIME_PRESETS = [
  { label: 'Madrugada', start: '00:00', end: '05:59' },
  { label: 'Mañana', start: '06:00', end: '11:59' },
  { label: 'Tarde', start: '12:00', end: '17:59' },
  { label: 'Noche', start: '18:00', end: '23:59' },
];

export default function TelemetryDashboard({ telemetryData, allTrips = [], rawTrips = [], planillasMap = null }) {
  const [selectedInterno, setSelectedInterno] = useState('');
  // Filtro opcional de franja horaria (vacío = mostrar todo). La fecha ya viene filtrada globalmente.
  const [showRangeFilter, setShowRangeFilter] = useState(false);
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');
  const startMs = hhmmToMs(rangeStart);
  const endMs = hhmmToMs(rangeEnd);
  const isRangeActive = startMs !== null || endMs !== null;
  const isRangeInvalid = false;
  // Si "Desde" es mayor que "Hasta" la franja cruza la medianoche (ej. 22:00 → 04:00)
  const crossesMidnight = startMs !== null && endMs !== null && startMs > endMs;

  const isInRange = (p) => {
    if (!isRangeActive) return true;
    if (!p.hora) return false;
    const t = timeToMs(p.hora);
    const s = startMs ?? 0;
    const e = (endMs ?? (86400000 - 60000)) + 59999; // incluye el minuto final completo
    return crossesMidnight ? (t >= s || t <= e) : (t >= s && t <= e);
  };

  const rangeLabel = `${rangeStart || '00:00'} — ${rangeEnd || '23:59'}`;

  const clearRange = () => {
    setRangeStart('');
    setRangeEnd('');
    setSelectedAlert(null);
  };
  const [selectedAlert, setSelectedAlert] = useState(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationStatus, setGenerationStatus] = useState('');
  const [resolvedAddresses, setResolvedAddresses] = useState({});
  const reportRef = useRef(null);

  const vehiclesList = useMemo(() => {
    const list = telemetryData.map(v => ({
      ...v,
      excesosRango: isRangeActive && !isRangeInvalid
        ? (v.puntos || []).filter(p => p.esExceso && isInRange(p)).length
        : v.excesos
    }));
    return list.sort((a, b) => b.excesosRango - a.excesosRango);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [telemetryData, startMs, endMs, isRangeInvalid]);

  const selectedVehicleData = useMemo(() => {
    return telemetryData.find(v => v.interno === selectedInterno) || null;
  }, [telemetryData, selectedInterno]);

  // Clear cached addresses when vehicle changes
  useEffect(() => {
    setResolvedAddresses({});
  }, [selectedInterno]);

  const addrKey = (p) => `${p.lat},${p.lng}`;

  const reportData = useMemo(() => {
    if (!selectedVehicleData || selectedVehicleData.excesos === 0) return [];
    
    const tripsPool = allTrips.length > 0 ? allTrips : rawTrips;

    const getTripConductor = (trip) => {
      if (!trip) return { name: null, source: null };
      const id = String(trip.viaje ?? '').trim();
      if (planillasMap && planillasMap.has(id) && String(planillasMap.get(id)).trim()) {
        return { name: String(planillasMap.get(id)).trim(), source: 'Planilla' };
      }
      if (trip.planilla && trip.planilla.conductor && String(trip.planilla.conductor).trim()) {
        return { name: String(trip.planilla.conductor).trim(), source: 'Planilla' };
      }
      if (trip.conductoresArray && trip.conductoresArray[0] && String(trip.conductoresArray[0]).trim()) {
        return { name: String(trip.conductoresArray[0]).trim(), source: 'Viaje' };
      }
      const ptCond = (trip.puntos || []).find(pt => pt.conductor && String(pt.conductor).trim());
      if (ptCond) {
        return { name: String(ptCond.conductor).trim(), source: 'Viaje' };
      }
      return { name: null, source: null };
    };

    // Enrich each alert with the corresponding trip and driver from Planillas / allTrips
    return selectedVehicleData.puntos.filter(p => p.esExceso && isInRange(p)).map(alert => {
      let matchedTripLabel = 'Sin viaje registrado';
      let matchedTrip = null;
      let fueraDeHorario = false;
      
      // Search in validatedTrips first, fallback to rawTrips if needed
      let possibleTrips = tripsPool.filter(t => 
        String(t.interno).trim() === String(selectedVehicleData.interno).trim() && 
        matchDate(t.fecha, alert.fecha)
      );
      if (possibleTrips.length === 0 && rawTrips.length > 0 && tripsPool !== rawTrips) {
        possibleTrips = rawTrips.filter(t => 
          String(t.interno).trim() === String(selectedVehicleData.interno).trim() && 
          matchDate(t.fecha, alert.fecha)
        );
      }
      
      if (possibleTrips.length > 0) {
        const alertTimeMs = timeToMs(alert.hora);
        let exactTrip = null;
        let closestTrip = possibleTrips[0];
        let minDistanceMs = Infinity;
        
        for (const trip of possibleTrips) {
          if (trip.puntos && trip.puntos.length > 0) {
            const firstPoint = trip.puntos[0];
            const lastPoint = trip.puntos[trip.puntos.length - 1];
            
            const startStr = firstPoint.hora_real || firstPoint.hora_est;
            const endStr = lastPoint.hora_real || lastPoint.hora_est;
            
            const startMs = timeToMs(startStr);
            const endMs = timeToMs(endStr);
            
            // 30 min buffer before and after route
            const BUFFER_MS = 30 * 60 * 1000; 
            
            if (startMs <= endMs) {
              // Normal route (doesn't cross midnight)
              if (alertTimeMs >= (startMs - BUFFER_MS) && alertTimeMs <= (endMs + BUFFER_MS)) {
                exactTrip = trip;
                break;
              }
              const dist = Math.min(Math.abs(alertTimeMs - startMs), Math.abs(alertTimeMs - endMs));
              if (dist < minDistanceMs) {
                minDistanceMs = dist;
                closestTrip = trip;
              }
            } else {
              // Route crosses midnight
              if (alertTimeMs >= (startMs - BUFFER_MS) || alertTimeMs <= (endMs + BUFFER_MS)) {
                exactTrip = trip;
                break;
              }
            }
          }
        }
        
        if (exactTrip) {
          matchedTrip = exactTrip;
          matchedTripLabel = `${exactTrip.viaje} | ${exactTrip.ruta}`;
        } else {
          matchedTrip = closestTrip;
          fueraDeHorario = true;
          matchedTripLabel = `${closestTrip.viaje} | ${closestTrip.ruta} (Fuera de horario)`;
        }
      }

      const { name: tripCond, source: condSource } = getTripConductor(matchedTrip);
      const gpsCond = alert.conductor && String(alert.conductor).trim().toUpperCase() !== 'DESCONOCIDO'
        ? String(alert.conductor).trim()
        : 'SIN IDENTIFICAR';

      const conductorFinal = tripCond || gpsCond;
      const fuenteConductor = tripCond ? condSource : 'GPS';
      const rutaFinal = matchedTrip ? `${matchedTrip.viaje} · ${matchedTrip.ruta}${fueraDeHorario ? ' (Fuera de horario)' : ''}` : null;

      return { 
        ...alert, 
        conductorFinal,
        fuenteConductor,
        rutaFinal,
        viajeStr: matchedTripLabel 
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVehicleData, allTrips, rawTrips, planillasMap, startMs, endMs, isRangeInvalid]);

  // Si hay un vehículo seleccionado, calculamos el centro inicial del mapa
  const mapCenter = useMemo(() => {
    if (selectedVehicleData && selectedVehicleData.puntos.length > 0) {
      const midIndex = Math.floor(selectedVehicleData.puntos.length / 2);
      return [selectedVehicleData.puntos[midIndex].lat, selectedVehicleData.puntos[midIndex].lng];
    }
    return DEFAULT_MAP_CENTER;
  }, [selectedVehicleData]);

  const handleDownloadReport = async () => {
    if (!reportRef.current) return;
    setIsGenerating(true);
    setGenerationStatus('Iniciando...');
    
    try {
      // 1. Fetch addresses sequentially to respect Nominatim limits (1 req/sec)
      const newAddresses = { ...resolvedAddresses };
      let hasNewAddresses = false;
      
      for (let i = 0; i < reportData.length; i++) {
        const p = reportData[i];
        if (!newAddresses[addrKey(p)]) {
          setGenerationStatus(`Obteniendo dirección ${i + 1} de ${reportData.length}...`);
          newAddresses[addrKey(p)] = await fetchAddress(p.lat, p.lng);
          hasNewAddresses = true;
          // Delay to respect OpenStreetMap API limit
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
      
      if (hasNewAddresses) {
        setResolvedAddresses(newAddresses);
        setGenerationStatus('Generando imagen...');
        // Wait for React to render the new state in the DOM
        await new Promise(resolve => setTimeout(resolve, 500));
      } else {
        setGenerationStatus('Generando imagen...');
      }

      // 2. Generate Image
      const htmlToImage = await import('html-to-image');

      const dataUrl = await htmlToImage.toPng(reportRef.current, {
        pixelRatio: 4, // Resolución ultra alta para evitar borrosidad en WhatsApp
        backgroundColor: '#ffffff', 
        style: {
          visibility: 'visible', // Forzamos a que sea visible en el render
          transform: 'none'
        }
      });
      
      const link = document.createElement('a');
      link.href = dataUrl;
      const rangeSuffix = isRangeActive && !isRangeInvalid
        ? `_${(rangeStart || '00:00').replace(':', 'h')}_a_${(rangeEnd || '23:59').replace(':', 'h')}`
        : '';
      link.download = `Reporte_Velocidad_Vehiculo_${selectedInterno}${rangeSuffix}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.error("Error generating report:", err);
      alert(`Hubo un error al generar el reporte de imagen: ${err.message || err}`);
    } finally {
      setIsGenerating(false);
      setGenerationStatus('');
    }
  };

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-8 duration-700">
      
      {/* Filters and Summary */}
      <div className="glass-panel p-8 rounded-[2.5rem] relative z-20">
        <div className="absolute top-0 left-10 w-24 h-1.5 bg-gradient-to-r from-red-400 to-rose-600 rounded-b-xl opacity-80"></div>
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
          <div>
            <h3 className="text-2xl font-extrabold text-slate-100 drop-shadow-sm">Mapa de Telemetría</h3>
            <p className="text-sm font-medium text-slate-400/80">Identificador visual de excesos de velocidad (&gt; {SPEED_LIMIT_KMH} km/h)</p>
          </div>
          
          <div className="w-full md:w-auto flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
          <button
            type="button"
            onClick={() => setShowRangeFilter(v => !v)}
            className={`h-[46px] px-4 rounded-xl border text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-all ${
              isRangeActive
                ? 'bg-rose-500/20 border-rose-400/60 text-rose-300'
                : 'bg-slate-800/40 border-white/10 text-slate-300 hover:bg-slate-700/60'
            }`}
            title="Filtro opcional por franja horaria"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg>
            {isRangeActive ? rangeLabel : 'Franja horaria'}
            <svg className={`w-3 h-3 transition-transform ${showRangeFilter ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path></svg>
          </button>
          <div className="w-full md:w-64">
            <SearchableSelect 
              label="Vehículo (N° Int)"
              value={selectedInterno}
              onChange={(val) => {
                setSelectedInterno(val);
                setSelectedAlert(null);
              }}
              options={[
                { value: '', label: 'Seleccione un vehículo...' },
                ...vehiclesList.map(v => ({
                  value: v.interno,
                  label: `${v.interno} (${v.excesosRango} excesos)`
                }))
              ]}
              placeholder="Seleccione un vehículo..."
              highlight={true}
              theme="rose"
            />
          </div>
          </div>
        </div>

        {showRangeFilter && (
          <div className="mt-6 pt-6 border-t border-slate-300/20">
            <div className="flex flex-col md:flex-row md:items-end gap-4">
              <div className="flex-1 md:max-w-[220px]">
                <TimeField label="Desde" value={rangeStart} placeholder="00:00" onChange={(v) => { setRangeStart(v); setSelectedAlert(null); }} />
              </div>
              <div className="hidden md:flex items-center h-[46px] text-slate-500 font-black">→</div>
              <div className="flex-1 md:max-w-[220px]">
                <TimeField label="Hasta" value={rangeEnd} placeholder="23:59" onChange={(v) => { setRangeEnd(v); setSelectedAlert(null); }} />
              </div>
              <div className="flex flex-wrap items-center gap-2 md:ml-2">
                {TIME_PRESETS.map(pr => {
                  const active = rangeStart === pr.start && rangeEnd === pr.end;
                  return (
                    <button
                      key={pr.label}
                      type="button"
                      onClick={() => { setRangeStart(pr.start); setRangeEnd(pr.end); setSelectedAlert(null); }}
                      className={`h-[34px] px-3 rounded-full border text-[11px] font-bold uppercase tracking-wider transition-all ${
                        active
                          ? 'bg-rose-500 border-rose-400 text-white'
                          : 'bg-slate-800/40 border-white/10 text-slate-300 hover:bg-slate-700/60'
                      }`}
                      title={`${pr.start} – ${pr.end}`}
                    >
                      {pr.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={clearRange}
                disabled={!isRangeActive}
                className="h-[46px] px-5 md:ml-auto rounded-xl border border-white/10 bg-slate-800/40 text-slate-300 text-xs font-bold uppercase tracking-wider hover:bg-slate-700/60 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                Limpiar
              </button>
            </div>
            <p className="mt-3 text-xs font-semibold text-slate-400/80">
              {isRangeActive
                ? `Mostrando alertas entre ${rangeLabel}${crossesMidnight ? ' (cruza medianoche)' : ''}. El reporte descargado usará esta franja.`
                : 'Opcional: sin franja horaria se muestran todas las alertas del periodo cargado.'}
            </p>
          </div>
        )}
      </div>

      {!selectedVehicleData ? (
        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
          <svg className="w-20 h-20 mb-4 opacity-20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"></path><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"></path></svg>
          <p className="text-lg font-medium">Seleccione un vehículo para cargar el mapa de ruta.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* Alertas Panel */}
          <div className="lg:col-span-1 glass-panel p-8 rounded-[2.5rem] flex flex-col h-[600px]">
             <div className="mb-6 border-b border-slate-300/30 pb-4 flex justify-between items-start">
                <div>
                  <h3 className="text-2xl font-extrabold text-slate-100 drop-shadow-sm flex items-center">
                    <span className="w-4 h-4 bg-rose-500 rounded-full mr-3 shadow-sm animate-pulse"></span>
                    Alertas
                  </h3>
                  <p className="text-sm font-medium text-slate-400/80 mt-1">
                    {reportData.length} registros de velocidad alta{isRangeActive && !isRangeInvalid ? ' en el rango' : ''}
                  </p>
                </div>
                
                {reportData.length > 0 && (
                  <button 
                    onClick={handleDownloadReport}
                    disabled={isGenerating}
                    className="px-3 py-2 rounded-xl bg-slate-800 border border-slate-600 hover:bg-rose-500 hover:border-rose-400 hover:text-white transition-all text-slate-300 flex items-center justify-center disabled:opacity-80 disabled:cursor-wait group gap-2"
                    title="Descargar Reporte"
                  >
                    {isGenerating ? (
                      <>
                        <svg className="w-4 h-4 animate-spin text-rose-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path></svg>
                        <span className="text-xs font-bold text-slate-300">{generationStatus || 'Cargando...'}</span>
                      </>
                    ) : (
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"></path></svg>
                    )}
                  </button>
                )}
             </div>
             
             <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar">
                {reportData.length > 0 ? (
                  <div className="space-y-3">
                    {reportData.map((p, idx) => {
                      const isSelected = selectedAlert && selectedAlert[0] === p.lat && selectedAlert[1] === p.lng;
                      return (
                        <div 
                          key={idx} 
                          onClick={() => setSelectedAlert([p.lat, p.lng])}
                          className={`flex justify-between items-start p-4 rounded-2xl border transition-all duration-300 group relative overflow-hidden cursor-pointer ${
                            isSelected 
                              ? 'bg-rose-500/20 border-rose-400 shadow-[0_0_20px_rgba(244,63,94,0.3)]' 
                              : 'bg-slate-800/40 border-white/10 hover:bg-slate-700/60 hover:shadow-[0_8px_20px_rgba(244,63,94,0.15)]'
                          }`}
                        >
                          <div className={`absolute left-0 top-0 bottom-0 w-1 shadow-[0_0_10px_rgba(244,63,94,0.8)] ${isSelected ? 'bg-white' : 'bg-rose-500'}`}></div>
                          <div className="pl-3 min-w-0 flex-1 pr-2">
                            <div className="flex items-center gap-2">
                              <span className={`${isSelected ? 'text-white drop-shadow-md' : 'text-rose-400'} font-black text-xl tracking-wide transition-colors`}>{p.velocidad} km/h</span>
                              {p.fuenteConductor === 'Planilla' && (
                                <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                  Planilla
                                </span>
                              )}
                              {p.fuenteConductor === 'Viaje' && (
                                <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                                  Viaje
                                </span>
                              )}
                            </div>
                            <span className="text-xs font-bold text-slate-300 mt-1 block truncate" title={p.conductorFinal}>
                              Cond: <span className="text-white">{p.conductorFinal}</span>
                            </span>
                            {p.rutaFinal && (
                              <span className="text-[11px] font-bold text-cyan-300/90 mt-0.5 block truncate" title={p.rutaFinal}>
                                Ruta: {p.rutaFinal}
                              </span>
                            )}
                            <span className="text-[10px] font-bold text-rose-300/70 mt-0.5 block">{p.fecha} - {p.hora}</span>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="text-[11px] font-bold text-slate-400 block tracking-wider">Lat: {p.lat.toFixed(4)}</span>
                            <span className="text-[11px] font-bold text-slate-400 block tracking-wider">Lng: {p.lng.toFixed(4)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex h-full items-center justify-center text-emerald-500 font-bold text-center">
                    <div className="flex flex-col items-center">
                      <svg className="w-12 h-12 mb-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
                      {isRangeActive && !isRangeInvalid
                        ? 'No hay excesos de velocidad en el rango seleccionado.'
                        : 'No hay excesos de velocidad registrados para este vehículo.'}
                    </div>
                  </div>
                )}
             </div>
          </div>

          {/* Map Panel */}
          <div className="lg:col-span-2 glass-panel p-2 rounded-[2.5rem] relative overflow-hidden h-[600px] shadow-[0_20px_40px_rgba(0,0,0,0.1)]">
            <MapContainer 
              key={selectedInterno} // Para forzar re-render cuando cambia el centro fuertemente
              center={mapCenter} 
              zoom={DEFAULT_MAP_ZOOM} 
              style={{ height: '100%', width: '100%', borderRadius: '2.2rem', zIndex: 0 }}
            >
              <MapController targetPoint={selectedAlert} />
              
              <TileLayer
                attribution={MAP_ATTRIBUTION}
                url={MAP_TILE_URL}
              />
              
              
              {/* Puntos de exceso de velocidad */}
              {reportData.map((p, idx) => {
                const isSelected = selectedAlert && selectedAlert[0] === p.lat && selectedAlert[1] === p.lng;
                
                return (
                  <CircleMarker 
                    key={idx}
                    center={[p.lat, p.lng]} 
                    pathOptions={{
                      ...SPEEDING_MARKER_STYLE,
                      fillColor: isSelected ? '#ffffff' : SPEEDING_MARKER_STYLE.fillColor,
                      color: isSelected ? '#ffffff' : SPEEDING_MARKER_STYLE.color,
                    }} 
                    radius={isSelected ? SPEEDING_MARKER_STYLE.radius * 1.5 : SPEEDING_MARKER_STYLE.radius}
                  >
                    <Popup className="font-sans font-bold">
                      <div className="text-center space-y-0.5">
                        <p className="text-rose-600 text-lg font-black">{p.velocidad} km/h</p>
                        <p className="text-xs text-slate-700 font-bold">Conductor: {p.conductorFinal}</p>
                        {p.rutaFinal && <p className="text-[11px] text-indigo-600 font-semibold">{p.rutaFinal}</p>}
                        <p className="text-[10px] text-slate-400">{p.fecha} · {p.hora}</p>
                      </div>
                    </Popup>
                  </CircleMarker>
                );
              })}
            </MapContainer>
          </div>
          
        </div>
      )}

      {/* Hidden Report for Export */}
      <div style={{ position: 'absolute', top: '-10000px', left: '-10000px' }}>
        <div ref={reportRef} className="w-[1050px] bg-white p-10 rounded-3xl border border-slate-200 flex flex-col gap-6 text-slate-800">
          <div className="border-b border-slate-200 pb-6 flex justify-between items-center">
            <div>
              <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight flex items-center">
                <span className="w-5 h-5 bg-rose-600 rounded-full mr-3 shadow-[0_0_15px_rgba(225,29,72,0.4)]"></span>
                Reporte de Velocidad
              </h1>
              <p className="text-slate-500 mt-2 font-medium">Historial de alertas - Vehículo <span className="text-rose-600 font-bold">{selectedInterno}</span></p>
              {isRangeActive && !isRangeInvalid && (
                <p className="text-slate-500 text-sm mt-1 font-semibold">
                  Franja horaria: <span className="text-slate-800">{rangeLabel}</span>
                </p>
              )}
            </div>
            <div className="text-right">
              <p className="text-2xl font-black text-slate-900">{reportData.length}</p>
              <p className="text-xs text-slate-500 uppercase tracking-wider font-bold">Total Excesos</p>
            </div>
          </div>

          <div className="flex-1 bg-slate-50 rounded-2xl p-6 border border-slate-200">
            {reportData.length > 0 ? (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-slate-500 border-b border-slate-300">
                    <th className="pb-3 font-bold uppercase">Fecha y Hora</th>
                    <th className="pb-3 font-bold uppercase">Velocidad</th>
                    <th className="pb-3 font-bold uppercase">Conductor</th>
                    <th className="pb-3 font-bold uppercase">Ubicación Aproximada</th>
                    <th className="pb-3 font-bold uppercase text-right">Viaje / Ruta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {reportData.map((p, idx) => (
                    <tr key={idx} className="hover:bg-slate-100 transition-colors">
                      <td className="py-3 text-slate-700 font-semibold whitespace-nowrap">
                        {p.fecha} <br/><span className="text-xs text-slate-500 font-medium">{p.hora}</span>
                      </td>
                      <td className="py-3 whitespace-nowrap">
                        <span className="text-rose-600 font-black text-base">{p.velocidad} km/h</span>
                      </td>
                      <td className="py-3 text-slate-800 font-bold text-xs pr-4">
                        {p.conductorFinal}
                      </td>
                      <td className="py-3 text-slate-600 text-xs pr-4 font-medium">
                        {resolvedAddresses[addrKey(p)] || `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`}
                      </td>
                      <td className="py-3 text-right">
                        <span className="bg-white text-slate-700 font-bold text-xs px-2 py-1 rounded-lg border border-slate-300 inline-block shadow-sm">
                          {p.viajeStr}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-center text-slate-500 font-medium py-10">Sin alertas registradas para este vehículo.</p>
            )}
          </div>
          
          <div className="text-center text-xs font-bold text-slate-400 uppercase tracking-widest mt-2">
            Generado automáticamente por SOTRAPPAL - {new Date().toLocaleDateString()}
          </div>
        </div>
      </div>
    </div>
  );
}
