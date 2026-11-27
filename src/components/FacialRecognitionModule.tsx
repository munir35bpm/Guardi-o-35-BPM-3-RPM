import React, { useState, useRef, useEffect } from 'react';
import {
  Camera,
  Upload,
  Scan,
  Sparkles,
  CheckCircle,
  AlertTriangle,
  Shield,
  RefreshCw,
  FileDown,
  MapPin,
  Eye,
  X,
  UserCheck,
  Info,
  Fingerprint,
  Sliders,
  Maximize2,
  ArrowRight,
  Layers,
} from 'lucide-react';
import { db } from '../backend/db';
import {
  ResultadoReconhecimentoFacial,
  CandidatoSimilaridadeFacial,
  SuspectWithDetails,
  VereditoTecnicoFacial,
} from '../types';
import { openSuspectDossier } from '../utils/dossierGenerator';

interface FacialRecognitionModuleProps {
  suspects?: SuspectWithDetails[];
  onSelectSuspectForDetail: (suspect: SuspectWithDetails) => void;
  onLocateOnMap?: (coords: { lat: number; lng: number }) => void;
  onTransferToNarrativeTriage?: (
    biometricSummary: string,
    extractedFilters: { cor_pele?: string; tatuagens?: string; sinais_particulares?: string }
  ) => void;
}

type FocusMode = 'completo' | 'marcas_tatuagens' | 'baixa_qualidade';

async function normalizeImageFile(file: File, maxDim = 1024, quality = 0.88): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Falha ao ler arquivo de imagem.'));
    reader.onload = (ev) => {
      const rawUrl = ev.target?.result as string;
      const img = new Image();
      img.onerror = () => resolve(rawUrl);
      img.onload = () => {
        try {
          let { width, height } = img;
          if (width <= maxDim && height <= maxDim && file.size < 900_000) {
            resolve(rawUrl);
            return;
          }
          const scale = Math.min(1, maxDim / Math.max(width, height));
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch {
          resolve(rawUrl);
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

function getVereditoBadge(veredito?: VereditoTecnicoFacial, score?: number) {
  const v =
    veredito ||
    ((score || 0) >= 80
      ? 'COMPATIVEL_FORTE'
      : (score || 0) >= 55
      ? 'COMPATIVEL_PARCIAL'
      : (score || 0) >= 35
      ? 'INCONCLUSIVO'
      : 'DIVERGENTE');

  switch (v) {
    case 'COMPATIVEL_FORTE':
      return {
        label: 'COMPATÍVEL FORTE',
        cls: 'bg-red-500/20 text-red-300 border-red-500/50',
      };
    case 'COMPATIVEL_PARCIAL':
      return {
        label: 'COMPATÍVEL PARCIAL',
        cls: 'bg-amber-500/20 text-amber-300 border-amber-500/50',
      };
    case 'INCONCLUSIVO':
      return {
        label: 'INCONCLUSIVO',
        cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40',
      };
    default:
      return {
        label: 'DIVERGENTE (NÃO COMPATÍVEL)',
        cls: 'bg-zinc-800 text-zinc-400 border-zinc-700',
      };
  }
}

function mapSkinToFilter(raw?: string): string {
  if (!raw) return '';
  const n = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (n.includes('NEGR') || n.includes('PRET') || n.includes('ESCUR')) return 'Negra';
  if (n.includes('PARD') || n.includes('MOREN')) return 'Parda';
  if (n.includes('BRANC') || n.includes('CLAR')) return 'Branca';
  return '';
}

export const FacialRecognitionModule: React.FC<FacialRecognitionModuleProps> = ({
  suspects,
  onSelectSuspectForDetail,
  onLocateOnMap,
  onTransferToNarrativeTriage,
}) => {
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [additionalContext, setAdditionalContext] = useState<string>('');
  const [focusMode, setFocusMode] = useState<FocusMode>('completo');
  const [contextFilters, setContextFilters] = useState({
    cor_pele: '',
    bairro: '',
    faccao: '',
  });
  const [showContextFilters, setShowContextFilters] = useState(false);

  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [result, setResult] = useState<ResultadoReconhecimentoFacial | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Side-by-side enlarged forensic comparison modal
  const [compareModal, setCompareModal] = useState<{
    candidate: CandidatoSimilaridadeFacial;
    activeRefUrl: string;
    activeRefLabel: string;
  } | null>(null);

  // Camera capture states
  const [isCameraOpen, setIsCameraOpen] = useState<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const liveSuspects: SuspectWithDetails[] =
    suspects && suspects.length > 0
      ? suspects
      : (db.infratores
          .map((i) => db.getInfratorFull(i.id))
          .filter(Boolean) as SuspectWithDetails[]);

  const suspectsWithPhotos = liveSuspects.filter(
    (s) => Boolean(s.foto_url && s.foto_url.trim().length > 20)
  );

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setError('Selecione um arquivo de imagem válido (JPG, PNG, WEBP).');
      return;
    }

    try {
      const normalized = await normalizeImageFile(file);
      setSelectedImage(normalized);
      setResult(null);
      setError(null);
    } catch (err: any) {
      setError(err?.message || 'Erro ao carregar imagem.');
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Selecione uma imagem válida (JPG, PNG, WEBP).');
      return;
    }
    try {
      const normalized = await normalizeImageFile(file);
      setSelectedImage(normalized);
      setResult(null);
      setError(null);
    } catch (err: any) {
      setError(err?.message || 'Erro ao carregar imagem.');
    }
  };

  const startCamera = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      streamRef.current = stream;
      setIsCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 100);
    } catch {
      setError('Não foi possível acessar a webcam/câmera. Verifique as permissões do navegador ou faça upload do arquivo.');
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setIsCameraOpen(false);
  };

  const capturePhoto = () => {
    if (videoRef.current && canvasRef.current) {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const maxDim = 1024;
      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      const scale = Math.min(1, maxDim / Math.max(vw, vh));
      canvas.width = Math.round(vw * scale);
      canvas.height = Math.round(vh * scale);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        setSelectedImage(dataUrl);
        setResult(null);
        setError(null);
        stopCamera();
      }
    }
  };

  const handleRunFacialRecognition = async () => {
    if (!selectedImage) {
      setError('Carregue ou capture uma fotografia antes de iniciar a varredura biométrica.');
      return;
    }

    setIsScanning(true);
    setError(null);
    setResult(null);

    try {
      const response = await fetch('/api/ai/facial-recognition-match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: selectedImage,
          additional_context: additionalContext,
          focus_mode: focusMode,
          filters: contextFilters,
        }),
      });

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('O servidor retornou uma resposta inesperada. Tente novamente.');
      }

      const json = await response.json();
      if (!response.ok) {
        throw new Error(json?.error || `Falha na perícia facial (HTTP ${response.status}).`);
      }

      if (!json || !json.analise_biometrica_imagem) {
        throw new Error('Resposta incompleta do motor biométrico. Tente novamente com uma imagem mais nítida.');
      }

      setResult(json);
    } catch (err: any) {
      setError(err?.message || 'Erro ao processar análise biométrica facial.');
    } finally {
      setIsScanning(false);
    }
  };

  const handleReset = () => {
    setSelectedImage(null);
    setAdditionalContext('');
    setContextFilters({ cor_pele: '', bairro: '', faccao: '' });
    setResult(null);
    setError(null);
    setCompareModal(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleLoadSample = (suspect: SuspectWithDetails) => {
    setSelectedImage(suspect.foto_url);
    setAdditionalContext(
      `Validação biométrica de referência (Bairro: ${suspect.enderecos?.[0]?.bairro || 'Santa Luzia'} • Facção: ${suspect.gangue_faccao || 'N/I'})`
    );
    setResult(null);
    setError(null);
  };

  const handleSendToNarrative = () => {
    if (!result || !onTransferToNarrativeTriage) return;
    const bio = result.analise_biometrica_imagem;
    const summaryParts = [
      `Suspeito analisado por biometria visual: ${bio.descricao_geral}`,
      `Faixa etária aparente: ${bio.faixa_etaria_estimada}.`,
      `Cor de pele: ${bio.cor_pele_estimada}.`,
      `Formato facial: ${bio.formato_rosto}.`,
      `Cabelo/Barba: ${bio.cabelo_e_barba}.`,
      bio.marcas_distintivas_visiveis ? `Marcas/Tatuagens visíveis: ${bio.marcas_distintivas_visiveis}.` : '',
      additionalContext ? `Contexto: ${additionalContext}.` : '',
    ].filter(Boolean);

    onTransferToNarrativeTriage(summaryParts.join(' '), {
      cor_pele: mapSkinToFilter(bio.cor_pele_estimada),
      tatuagens:
        bio.marcas_distintivas_visiveis &&
        !bio.marcas_distintivas_visiveis.toLowerCase().includes('nenhum')
          ? bio.marcas_distintivas_visiveis
          : '',
      sinais_particulares: bio.cabelo_e_barba || '',
    });
  };

  const sampleSuspects = suspectsWithPhotos.slice(0, 4);
  const topCandidate = result?.candidatos_compativeis?.[0];
  const hasPositiveMatch = Boolean(
    topCandidate &&
      topCandidate.score_similaridade_facial >= 55 &&
      topCandidate.veredito_tecnico !== 'DIVERGENTE'
  );

  return (
    <div className="space-y-6 font-mono">
      {/* Header Panel */}
      <div className="bg-[#0F0F12] border border-zinc-800 rounded p-5 shadow-2xl tactical-corner">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4 border-b border-zinc-800 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-cyan-500/10 border border-cyan-500/30 rounded text-cyan-400">
              <Scan className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-zinc-100 text-xs uppercase tracking-widest">
                Reconhecimento Facial Comparativo &amp; Biometria IA // 35º BPM
              </h3>
              <p className="text-[10px] text-zinc-400 font-sans mt-0.5">
                Confronto visual direto foto-a-foto contra o acervo oficial ({suspectsWithPhotos.length} fichas com foto cadastrada + galeria de tatuagens/marcas).
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[9px] text-cyan-400 bg-cyan-950/40 border border-cyan-800/50 px-2 py-0.5 rounded font-bold uppercase tracking-wider flex items-center gap-1">
              <Sparkles className="w-3 h-3" /> Visão Comparativa FISWG • Alta Precisão
            </span>
          </div>
        </div>

        {/* Input & Capture Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Image Upload / Camera Preview */}
          <div className="lg:col-span-5 space-y-3">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              className={`relative border-2 border-dashed rounded-lg overflow-hidden transition flex flex-col items-center justify-center min-h-[290px] bg-[#0A0A0B] ${
                selectedImage
                  ? 'border-cyan-500/60'
                  : 'border-zinc-700 hover:border-cyan-500/50 hover:bg-zinc-900/40'
              }`}
            >
              {isCameraOpen ? (
                <div className="relative w-full h-full flex flex-col items-center bg-black p-2">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    className="w-full max-h-[240px] object-cover rounded border border-cyan-500/40"
                  />
                  <canvas ref={canvasRef} className="hidden" />
                  <div className="flex gap-2 mt-3 w-full">
                    <button
                      onClick={capturePhoto}
                      className="flex-1 py-2 bg-cyan-500 hover:bg-cyan-400 text-black font-black text-xs rounded uppercase flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" /> Capturar Face
                    </button>
                    <button
                      onClick={stopCamera}
                      className="px-3 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs rounded uppercase cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : selectedImage ? (
                <div className="relative w-full h-full flex flex-col items-center p-2">
                  <div className="relative w-full max-h-[260px] flex items-center justify-center overflow-hidden rounded bg-black">
                    <img
                      src={selectedImage}
                      alt="Alvo em análise"
                      className="max-h-[260px] w-auto object-contain rounded"
                    />
                    {isScanning && (
                      <div className="absolute inset-0 bg-cyan-950/35 pointer-events-none flex flex-col items-center justify-center">
                        <div className="w-full h-1 bg-cyan-400 shadow-[0_0_15px_#22d3ee] animate-bounce" />
                        <span className="mt-3 px-2.5 py-1 bg-black/85 border border-cyan-500/60 text-cyan-300 text-[10px] font-bold uppercase tracking-widest rounded animate-pulse">
                          Confrontando marcos faciais contra {suspectsWithPhotos.length} fichas...
                        </span>
                      </div>
                    )}
                    <button
                      onClick={handleReset}
                      title="Remover imagem"
                      className="absolute top-2 right-2 p-1.5 bg-black/70 hover:bg-red-600 text-white rounded-full transition cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="w-full flex justify-between items-center mt-2 px-1 text-[10px] text-zinc-400">
                    <span className="text-cyan-400 font-bold flex items-center gap-1">
                      <CheckCircle className="w-3 h-3" /> Imagem normalizada pronta para confronto
                    </span>
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="text-zinc-300 hover:text-white underline cursor-pointer"
                    >
                      Trocar Foto
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="p-6 text-center cursor-pointer flex flex-col items-center justify-center w-full h-full"
                >
                  <div className="w-14 h-14 rounded-full bg-zinc-900 border border-zinc-700 flex items-center justify-center mb-3 text-cyan-400">
                    <Upload className="w-6 h-6" />
                  </div>
                  <p className="text-xs font-bold text-zinc-200 uppercase">
                    Arraste a foto do suspeito ou clique para enviar
                  </p>
                  <p className="text-[10px] text-zinc-500 font-sans mt-1 max-w-xs">
                    Câmera de segurança (CCTV), foto de abordagem, print de celular ou foto de tatuagem/cicatriz (JPG, PNG, WEBP).
                  </p>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileUpload}
                className="hidden"
              />
            </div>

            {/* Action Buttons for Input */}
            <div className="flex gap-2">
              <button
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 py-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-bold rounded flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-cyan-400" /> Carregar Arquivo
              </button>
              <button
                onClick={isCameraOpen ? stopCamera : startCamera}
                className="flex-1 py-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-bold rounded flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5 text-amber-400" /> {isCameraOpen ? 'Fechar Câmera' : 'Usar Câmera'}
              </button>
            </div>
          </div>

          {/* Right Column: Mode, Context, Filters & Execute */}
          <div className="lg:col-span-7 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              {/* Modo de Perícia */}
              <div>
                <label className="block text-[10px] text-zinc-400 uppercase font-bold mb-1.5">
                  Modo de Perícia Visual (Calibração do Motor)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    {
                      id: 'completo' as FocusMode,
                      title: 'Rosto Completo',
                      desc: 'Marcos craniofaciais FISWG',
                    },
                    {
                      id: 'marcas_tatuagens' as FocusMode,
                      title: 'Rosto + Tatuagens',
                      desc: 'Prioriza marcas e galeria',
                    },
                    {
                      id: 'baixa_qualidade' as FocusMode,
                      title: 'CCTV / Parcial',
                      desc: 'Ângulo, boné, baixa nitidez',
                    },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFocusMode(opt.id)}
                      className={`p-2 rounded border text-left transition cursor-pointer ${
                        focusMode === opt.id
                          ? 'bg-cyan-500/15 border-cyan-500 text-cyan-200'
                          : 'bg-[#0A0A0B] border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                      }`}
                    >
                      <span className="text-[10px] font-black uppercase block">{opt.title}</span>
                      <span className="text-[9px] text-zinc-500 font-sans block mt-0.5">{opt.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Contexto adicional */}
              <div>
                <label className="block text-[10px] text-zinc-400 uppercase font-bold mb-1">
                  Pistas Operacionais Complementares (Opcional)
                </label>
                <textarea
                  value={additionalContext}
                  onChange={(e) => setAdditionalContext(e.target.value)}
                  rows={2}
                  placeholder="Ex: Indivíduo flagrado por câmera no Bairro São Benedito, aparente tatuagem no pescoço/braço, estatura mediana (~1,75m)..."
                  className="w-full bg-[#0A0A0B] text-zinc-200 p-2.5 rounded border border-zinc-800 focus:outline-none focus:border-cyan-500 text-xs font-sans leading-relaxed"
                />
              </div>

              {/* Filtros opcionais de priorização */}
              <div className="bg-[#0A0A0B] border border-zinc-800 rounded p-2.5">
                <button
                  type="button"
                  onClick={() => setShowContextFilters(!showContextFilters)}
                  className="w-full flex items-center justify-between text-[10px] text-zinc-300 hover:text-cyan-300 uppercase font-bold cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5 text-cyan-400" />
                    Priorização por Contexto (Bairro / Pele / Facção)
                  </span>
                  <span className="text-zinc-500">{showContextFilters ? 'Ocultar' : 'Opcional'}</span>
                </button>
                {showContextFilters && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2.5 pt-2.5 border-t border-zinc-800">
                    <select
                      value={contextFilters.cor_pele}
                      onChange={(e) => setContextFilters({ ...contextFilters, cor_pele: e.target.value })}
                      className="bg-[#0F0F12] border border-zinc-800 text-zinc-200 text-[11px] px-2 py-1.5 rounded"
                    >
                      <option value="">Pele: Todas</option>
                      <option value="Parda">Parda</option>
                      <option value="Negra">Negra / Preta</option>
                      <option value="Branca">Branca</option>
                    </select>
                    <select
                      value={contextFilters.bairro}
                      onChange={(e) => setContextFilters({ ...contextFilters, bairro: e.target.value })}
                      className="bg-[#0F0F12] border border-zinc-800 text-zinc-200 text-[11px] px-2 py-1.5 rounded"
                    >
                      <option value="">Bairro: Qualquer</option>
                      <option value="Bom Destino">Bom Destino</option>
                      <option value="São Benedito">São Benedito</option>
                      <option value="Palmital">Palmital</option>
                      <option value="Baronesa">Baronesa</option>
                      <option value="Cristina">Cristina</option>
                      <option value="Duquesa">Duquesa</option>
                      <option value="Asteca">Asteca</option>
                      <option value="Frimisa">Frimisa</option>
                      <option value="Centro">Centro</option>
                    </select>
                    <input
                      type="text"
                      value={contextFilters.faccao}
                      onChange={(e) => setContextFilters({ ...contextFilters, faccao: e.target.value })}
                      placeholder="Facção / Gangue..."
                      className="bg-[#0F0F12] border border-zinc-800 text-zinc-200 text-[11px] px-2 py-1.5 rounded"
                    />
                  </div>
                )}
              </div>

              {/* Quick Test / Calibration Gallery from DB */}
              {sampleSuspects.length > 0 && (
                <div className="bg-[#0A0A0B] border border-zinc-800/80 rounded p-2.5">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] text-zinc-400 uppercase font-bold flex items-center gap-1.5">
                      <Fingerprint className="w-3.5 h-3.5 text-amber-400" />
                      Validação Rápida (Amostra do Acervo 35º BPM):
                    </span>
                    <span className="text-[9px] text-zinc-500">Clique para testar</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {sampleSuspects.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => handleLoadSample(s)}
                        className="flex items-center gap-2 p-1.5 rounded bg-zinc-900/70 hover:bg-zinc-800 border border-zinc-800 hover:border-cyan-500/50 transition text-left cursor-pointer group"
                      >
                        <img
                          src={s.foto_url}
                          alt={s.vulgo}
                          className="w-8 h-8 rounded object-cover border border-zinc-700 group-hover:border-cyan-400 flex-shrink-0"
                        />
                        <div className="min-w-0">
                          <span className="text-[10px] font-bold text-zinc-200 block truncate">
                            {s.vulgo}
                          </span>
                          <span className="text-[8px] text-zinc-500 block truncate">
                            {s.nome_completo.split(' ')[0]}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Submit Button & Error */}
            <div className="space-y-2.5 pt-1">
              <button
                onClick={handleRunFacialRecognition}
                disabled={isScanning || !selectedImage}
                className="w-full py-3 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 disabled:from-zinc-800 disabled:to-zinc-800 disabled:text-zinc-500 text-black font-black rounded text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/20 transition cursor-pointer"
              >
                {isScanning ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" /> Executando Confronto Biométrico Visual...
                  </>
                ) : (
                  <>
                    <Scan className="w-4 h-4 stroke-[2.5]" /> Iniciar Confronto Facial &amp; Biometria ({suspectsWithPhotos.length} Alvos)
                  </>
                )}
              </button>

              {error && (
                <div className="p-3 bg-red-950/40 border border-red-900 text-red-200 rounded text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-400 flex-shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Results View */}
      {result && (
        <div className="space-y-6">
          {/* Forensic Summary Banner */}
          <div
            className={`border rounded p-4 shadow-xl flex flex-wrap items-start justify-between gap-3 ${
              hasPositiveMatch
                ? 'bg-gradient-to-r from-cyan-950/40 via-[#0F0F12] to-[#0F0F12] border-cyan-800/60'
                : 'bg-gradient-to-r from-zinc-900 via-[#0F0F12] to-[#0F0F12] border-zinc-700'
            }`}
          >
            <div className="flex items-start gap-3 flex-1 min-w-[260px]">
              {hasPositiveMatch ? (
                <UserCheck className="w-5 h-5 text-cyan-400 flex-shrink-0 mt-0.5" />
              ) : (
                <Info className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] text-cyan-400 uppercase font-bold tracking-wider">
                    PARECER PERICIAL FORENSE // CONFRONTO VISUAL DIRETO
                  </span>
                  {result.total_fotos_comparadas !== undefined && (
                    <span className="text-[9px] bg-zinc-900 border border-zinc-700 text-zinc-300 px-1.5 py-0.5 rounded font-bold">
                      {result.total_fotos_comparadas} foto(s) oficial(is) confrontada(s)
                    </span>
                  )}
                  <span className="text-[9px] bg-emerald-950/60 border border-emerald-700/60 text-emerald-300 px-1.5 py-0.5 rounded font-bold">
                    {result.motor_utilizado === 'IA_VISAO_COMPARATIVA_MULTIMODAL'
                      ? 'MOTOR VISUAL MULTIMODAL'
                      : 'VERIFICAÇÃO LOCAL'}
                  </span>
                </div>
                <p className="text-xs font-sans text-zinc-200 leading-relaxed">
                  {result.resumo_parecer_forense}
                </p>
              </div>
            </div>

            {onTransferToNarrativeTriage && (
              <button
                type="button"
                onClick={handleSendToNarrative}
                className="px-3 py-2 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/50 text-amber-300 text-[10px] font-bold uppercase rounded flex items-center gap-1.5 transition cursor-pointer flex-shrink-0"
              >
                <span>Enviar Características p/ Triagem B.O.</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Left Panel: Biometric Feature Extraction */}
            <div className="xl:col-span-4 bg-[#0F0F12] border border-zinc-800 rounded p-5 shadow-2xl tactical-corner space-y-4">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
                <div className="flex items-center gap-2">
                  <Fingerprint className="w-4 h-4 text-cyan-400" />
                  <h4 className="font-bold text-zinc-100 text-xs uppercase tracking-wider">
                    Biometria Extraída da Foto
                  </h4>
                </div>
                {result.analise_biometrica_imagem.qualidade_imagem && (
                  <span
                    className={`text-[9px] px-1.5 py-0.5 rounded font-black border ${
                      result.analise_biometrica_imagem.qualidade_imagem === 'ALTA'
                        ? 'bg-emerald-950/50 border-emerald-700 text-emerald-300'
                        : result.analise_biometrica_imagem.qualidade_imagem === 'MEDIA'
                        ? 'bg-amber-950/50 border-amber-700 text-amber-300'
                        : 'bg-red-950/50 border-red-700 text-red-300'
                    }`}
                  >
                    QUALIDADE {result.analise_biometrica_imagem.qualidade_imagem}
                  </span>
                )}
              </div>

              {selectedImage && (
                <div className="bg-[#0A0A0B] p-2 rounded border border-zinc-800 flex justify-center">
                  <img
                    src={selectedImage}
                    alt="Face analisada"
                    className="h-36 w-auto object-contain rounded border border-cyan-500/30"
                  />
                </div>
              )}

              {result.analise_biometrica_imagem.observacao_qualidade && (
                <div className="bg-cyan-950/20 border border-cyan-900/40 rounded p-2.5 text-[11px] font-sans text-cyan-200">
                  <span className="text-[9px] font-mono text-cyan-400 uppercase font-bold block mb-0.5">
                    Diagnóstico de Enquadramento / Nitidez
                  </span>
                  {result.analise_biometrica_imagem.observacao_qualidade}
                  {result.analise_biometrica_imagem.acessorios_oclusao && (
                    <span className="block text-zinc-400 mt-1 text-[10px]">
                      Oclusões/Acessórios: {result.analise_biometrica_imagem.acessorios_oclusao}
                    </span>
                  )}
                </div>
              )}

              <div className="space-y-2 text-xs">
                <div className="bg-[#0A0A0B] p-2.5 rounded border border-zinc-800">
                  <span className="text-[9px] text-zinc-500 block uppercase font-bold">
                    Descrição Morfológica Geral
                  </span>
                  <p className="text-zinc-200 font-sans mt-1 leading-relaxed">
                    {result.analise_biometrica_imagem.descricao_geral}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-[#0A0A0B] p-2 rounded border border-zinc-800">
                    <span className="text-[9px] text-zinc-500 block uppercase">Faixa Etária</span>
                    <span className="text-cyan-300 font-bold">
                      {result.analise_biometrica_imagem.faixa_etaria_estimada}
                    </span>
                  </div>
                  <div className="bg-[#0A0A0B] p-2 rounded border border-zinc-800">
                    <span className="text-[9px] text-zinc-500 block uppercase">Formato Facial</span>
                    <span className="text-zinc-200 font-bold">
                      {result.analise_biometrica_imagem.formato_rosto}
                    </span>
                  </div>
                  <div className="bg-[#0A0A0B] p-2 rounded border border-zinc-800">
                    <span className="text-[9px] text-zinc-500 block uppercase">Tom de Pele</span>
                    <span className="text-zinc-200 font-bold">
                      {result.analise_biometrica_imagem.cor_pele_estimada}
                    </span>
                  </div>
                  <div className="bg-[#0A0A0B] p-2 rounded border border-zinc-800">
                    <span className="text-[9px] text-zinc-500 block uppercase">Cabelo / Barba</span>
                    <span className="text-zinc-200 font-sans text-[11px]">
                      {result.analise_biometrica_imagem.cabelo_e_barba}
                    </span>
                  </div>
                </div>

                {result.analise_biometrica_imagem.estrutura_ossea_mandibula && (
                  <div className="bg-[#0A0A0B] p-2 rounded border border-zinc-800">
                    <span className="text-[9px] text-zinc-500 block uppercase font-bold">
                      Estrutura Óssea / Mandíbula / Queixo
                    </span>
                    <span className="text-zinc-300 font-sans text-[11px]">
                      {result.analise_biometrica_imagem.estrutura_ossea_mandibula}
                    </span>
                  </div>
                )}

                {result.analise_biometrica_imagem.olhos_sobrancelhas && (
                  <div className="bg-[#0A0A0B] p-2 rounded border border-zinc-800">
                    <span className="text-[9px] text-zinc-500 block uppercase font-bold">
                      Região Ocular &amp; Sobrancelhas
                    </span>
                    <span className="text-zinc-300 font-sans text-[11px]">
                      {result.analise_biometrica_imagem.olhos_sobrancelhas}
                    </span>
                  </div>
                )}

                {result.analise_biometrica_imagem.padrao_nasal_labial && (
                  <div className="bg-[#0A0A0B] p-2 rounded border border-zinc-800">
                    <span className="text-[9px] text-zinc-500 block uppercase font-bold">
                      Padrão Nasal &amp; Labial
                    </span>
                    <span className="text-zinc-300 font-sans text-[11px]">
                      {result.analise_biometrica_imagem.padrao_nasal_labial}
                    </span>
                  </div>
                )}

                {result.analise_biometrica_imagem.orelhas_e_contorno && (
                  <div className="bg-[#0A0A0B] p-2 rounded border border-zinc-800">
                    <span className="text-[9px] text-zinc-500 block uppercase font-bold">
                      Orelhas &amp; Contorno Lateral
                    </span>
                    <span className="text-zinc-300 font-sans text-[11px]">
                      {result.analise_biometrica_imagem.orelhas_e_contorno}
                    </span>
                  </div>
                )}

                <div className="bg-[#0A0A0B] p-2.5 rounded border border-zinc-800">
                  <span className="text-[9px] text-amber-400 block uppercase font-bold">
                    Marcas Distintivas / Tatuagens Visíveis
                  </span>
                  <span className="text-amber-200 font-sans text-[11px] block mt-0.5">
                    {result.analise_biometrica_imagem.marcas_distintivas_visiveis}
                  </span>
                </div>
              </div>
            </div>

            {/* Right Panel: Candidate Similarity Cards */}
            <div className="xl:col-span-8 bg-[#0F0F12] border border-zinc-800 rounded p-5 shadow-2xl tactical-corner flex flex-col">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5 mb-4">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-amber-500" />
                  <h4 className="font-bold text-zinc-100 text-xs uppercase tracking-wider">
                    Candidatos Confrontados no Acervo ({result.candidatos_compativeis?.length || 0})
                  </h4>
                </div>
                <span className="text-[9px] bg-zinc-900 border border-zinc-800 text-amber-400 px-1.5 py-0.5 rounded font-bold">
                  RANKING CALIBRADO FISWG
                </span>
              </div>

              <div className="space-y-4 overflow-y-auto max-h-[720px] pr-1">
                {result.candidatos_compativeis && result.candidatos_compativeis.length > 0 ? (
                  result.candidatos_compativeis.map((cand: CandidatoSimilaridadeFacial, idx: number) => {
                    const score = Math.round(cand.score_similaridade_facial || 0);
                    const veredito = getVereditoBadge(cand.veredito_tecnico, score);
                    const isHigh = score >= 80 && cand.veredito_tecnico !== 'DIVERGENTE';
                    const isMed = score >= 55 && score < 80 && cand.veredito_tecnico !== 'DIVERGENTE';
                    const gallery = cand.suspect_details?.galeria_fotos || [];

                    return (
                      <div
                        key={cand.infrator_id || idx}
                        className={`bg-[#0A0A0B] border rounded p-4 space-y-3.5 transition ${
                          isHigh
                            ? 'border-red-500/50 shadow-lg shadow-red-950/20'
                            : isMed
                            ? 'border-amber-500/40'
                            : 'border-zinc-800'
                        }`}
                      >
                        {/* Header & Side-by-Side Comparison */}
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div className="flex items-center gap-3">
                            {/* Side-by-side mini comparison with click-to-zoom */}
                            <button
                              type="button"
                              onClick={() =>
                                setCompareModal({
                                  candidate: cand,
                                  activeRefUrl: cand.suspect_details?.foto_url || '',
                                  activeRefLabel: 'Foto Principal (Rosto)',
                                })
                              }
                              className="flex items-center gap-1.5 bg-black p-1.5 rounded border border-zinc-800 hover:border-cyan-500/70 transition cursor-pointer group relative"
                              title="Clique para abrir comparador forense ampliado lado a lado"
                            >
                              {selectedImage && (
                                <div className="relative">
                                  <img
                                    src={selectedImage}
                                    alt="Consulta"
                                    className="w-14 h-14 object-cover rounded border border-cyan-500/50"
                                  />
                                  <span className="absolute bottom-0 inset-x-0 bg-black/75 text-[7px] text-cyan-300 text-center font-bold uppercase">
                                    CONSULTA
                                  </span>
                                </div>
                              )}
                              <span className="text-[10px] text-zinc-500 font-black">VS</span>
                              <div className="relative">
                                <img
                                  src={
                                    cand.suspect_details?.foto_url ||
                                    'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=300&h=300&fit=crop'
                                  }
                                  alt={cand.vulgo}
                                  className="w-14 h-14 object-cover rounded border border-amber-500/50"
                                />
                                <span className="absolute bottom-0 inset-x-0 bg-black/75 text-[7px] text-amber-300 text-center font-bold uppercase">
                                  BANCO
                                </span>
                              </div>
                              <Maximize2 className="w-3 h-3 text-cyan-400 opacity-0 group-hover:opacity-100 absolute top-1 right-1 transition" />
                            </button>

                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 font-black">
                                  #{idx + 1}
                                </span>
                                <h5 className="font-bold text-zinc-100 text-xs">
                                  {cand.nome_completo}
                                </h5>
                                <span className={`text-[9px] px-1.5 py-0.5 rounded border font-black ${veredito.cls}`}>
                                  {veredito.label}
                                </span>
                              </div>
                              <span className="text-[11px] text-amber-400 font-bold block mt-0.5">
                                Vulgo: &quot;{cand.vulgo}&quot;
                              </span>
                              {cand.suspect_details && (
                                <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] text-zinc-400">
                                  <span>Facção: {cand.suspect_details.gangue_faccao || 'N/I'}</span>
                                  <span>•</span>
                                  <span
                                    className={
                                      cand.suspect_details.status_mandado_prisao
                                        ? 'text-red-400 font-bold'
                                        : 'text-zinc-400'
                                    }
                                  >
                                    Mandado Ativo: {cand.suspect_details.status_mandado_prisao ? 'SIM' : 'NÃO'}
                                  </span>
                                  {cand.foto_referencia_comparada && (
                                    <>
                                      <span>•</span>
                                      <span className="text-cyan-400">Ref: {cand.foto_referencia_comparada}</span>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Score Meter */}
                          <div className="flex flex-col items-end">
                            <span className="text-[9px] text-zinc-500 uppercase font-bold">
                              Similaridade Biométrica
                            </span>
                            <div
                              className={`mt-0.5 px-3 py-1 rounded text-sm font-black border ${
                                isHigh
                                  ? 'bg-red-500/20 text-red-400 border-red-500/50'
                                  : isMed
                                  ? 'bg-amber-500/20 text-amber-400 border-amber-500/50'
                                  : 'bg-zinc-800 text-zinc-300 border-zinc-700'
                              }`}
                            >
                              {score}%
                            </div>
                            <span className="text-[9px] text-zinc-500 mt-1">
                              Confiança:{' '}
                              <strong
                                className={
                                  cand.nivel_confianca === 'ALTA'
                                    ? 'text-red-400'
                                    : cand.nivel_confianca === 'MEDIA'
                                    ? 'text-amber-400'
                                    : 'text-zinc-400'
                                }
                              >
                                {cand.nivel_confianca}
                              </strong>
                            </span>
                          </div>
                        </div>

                        {/* 4 Biometric Sub-Score Bars */}
                        {cand.subscores_biometricos && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-[#0F0F12] p-2.5 rounded border border-zinc-800/80">
                            {[
                              { label: 'Crânio / Rosto', val: cand.subscores_biometricos.estrutura_craniofacial },
                              { label: 'Olhos / Sobranc.', val: cand.subscores_biometricos.regiao_ocular_sobrancelhas },
                              { label: 'Nariz / Mandíbula', val: cand.subscores_biometricos.nariz_boca_mandibula },
                              { label: 'Marcas / Pele', val: cand.subscores_biometricos.marcas_tatuagens_pele },
                            ].map((sub) => {
                              const pct = Math.max(0, Math.min(100, Math.round(sub.val || 0)));
                              return (
                                <div key={sub.label} className="space-y-1">
                                  <div className="flex justify-between text-[9px]">
                                    <span className="text-zinc-400 truncate">{sub.label}</span>
                                    <span className="text-zinc-200 font-bold">{pct}%</span>
                                  </div>
                                  <div className="w-full h-1.5 bg-zinc-900 rounded overflow-hidden">
                                    <div
                                      className={`h-full rounded ${
                                        pct >= 75
                                          ? 'bg-emerald-500'
                                          : pct >= 50
                                          ? 'bg-amber-500'
                                          : 'bg-zinc-600'
                                      }`}
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Convergent & Divergent Points */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="bg-[#0F0F12] p-2.5 rounded border border-zinc-800/80">
                            <span className="text-[9px] text-emerald-400 uppercase font-bold block mb-1.5">
                              Pontos Convergentes ({cand.pontos_convergentes_faciais?.length || 0})
                            </span>
                            {cand.pontos_convergentes_faciais && cand.pontos_convergentes_faciais.length > 0 ? (
                              <ul className="space-y-1 text-[11px] font-sans text-zinc-300">
                                {cand.pontos_convergentes_faciais.map((pt, i) => (
                                  <li key={i} className="flex items-start gap-1.5">
                                    <CheckCircle className="w-3 h-3 text-emerald-400 flex-shrink-0 mt-0.5" />
                                    <span>{pt}</span>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <span className="text-[10px] text-zinc-500 italic">Nenhum marco estrutural convergente relevante.</span>
                            )}
                          </div>

                          <div className="bg-[#0F0F12] p-2.5 rounded border border-zinc-800/80">
                            <span className="text-[9px] text-zinc-400 uppercase font-bold block mb-1.5">
                              Pontos Divergentes / Observações ({cand.pontos_divergentes_faciais?.length || 0})
                            </span>
                            {cand.pontos_divergentes_faciais && cand.pontos_divergentes_faciais.length > 0 ? (
                              <ul className="space-y-1 text-[11px] font-sans text-zinc-400">
                                {cand.pontos_divergentes_faciais.map((pt, i) => (
                                  <li key={i} className="flex items-start gap-1.5">
                                    <Info className="w-3 h-3 text-zinc-500 flex-shrink-0 mt-0.5" />
                                    <span>{pt}</span>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <span className="text-[10px] text-zinc-500 italic">Nenhuma divergência estrutural significativa.</span>
                            )}
                          </div>
                        </div>

                        {/* Forensic Justification */}
                        <div className="bg-[#0F0F12] p-3 rounded border border-zinc-800">
                          <span className="text-[9px] text-cyan-400 uppercase font-bold block mb-1">
                            Justificativa Pericial Comparativa
                          </span>
                          <p className="text-xs font-sans text-zinc-300 leading-relaxed">
                            {cand.justificativa_pericial}
                          </p>
                        </div>

                        {/* Operational Recommendation */}
                        <div className="bg-amber-950/20 p-3 rounded border border-amber-900/40">
                          <span className="text-[9px] text-amber-400 uppercase font-bold flex items-center gap-1 mb-1">
                            <Shield className="w-3 h-3" /> Recomendação Operacional para a Guarnição
                          </span>
                          <p className="text-xs font-sans text-amber-200 font-semibold leading-relaxed">
                            {cand.recomendacao_operacional}
                          </p>
                        </div>

                        {/* Quick Action Buttons */}
                        <div className="flex flex-wrap gap-2 justify-end pt-1">
                          <button
                            type="button"
                            onClick={() =>
                              setCompareModal({
                                candidate: cand,
                                activeRefUrl: cand.suspect_details?.foto_url || '',
                                activeRefLabel: 'Foto Principal (Rosto)',
                              })
                            }
                            className="px-2.5 py-1.5 bg-cyan-950/60 hover:bg-cyan-900/70 text-cyan-300 border border-cyan-700/60 text-[10px] font-bold rounded flex items-center gap-1 transition cursor-pointer"
                          >
                            <Layers className="w-3 h-3" /> Comparar Lado a Lado {gallery.length > 0 ? `(+${gallery.length} fotos)` : ''}
                          </button>

                          {cand.suspect_details?.enderecos?.[0]?.geom_ponto && onLocateOnMap && (
                            <button
                              type="button"
                              onClick={() =>
                                onLocateOnMap({
                                  lat: cand.suspect_details!.enderecos[0].geom_ponto.lat,
                                  lng: cand.suspect_details!.enderecos[0].geom_ponto.lng,
                                })
                              }
                              className="px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 text-[10px] font-bold rounded flex items-center gap-1 transition cursor-pointer"
                            >
                              <MapPin className="w-3 h-3 text-cyan-400" /> Localizar no Mapa
                            </button>
                          )}

                          {cand.suspect_details && (
                            <button
                              type="button"
                              onClick={() => onSelectSuspectForDetail(cand.suspect_details!)}
                              className="px-2.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[10px] font-bold rounded flex items-center gap-1 transition cursor-pointer"
                            >
                              <Eye className="w-3 h-3" /> Abrir Ficha Completa
                            </button>
                          )}

                          {cand.suspect_details && (
                            <button
                              type="button"
                              onClick={() => openSuspectDossier(cand.infrator_id, cand.suspect_details)}
                              className="px-3 py-1.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-black font-black text-[10px] rounded uppercase flex items-center gap-1 transition cursor-pointer"
                            >
                              <FileDown className="w-3.5 h-3.5 stroke-[2.5]" /> Extrair Ficha PDF
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-10 text-zinc-400 text-xs font-sans">
                    Nenhum indivíduo do acervo apresentou compatibilidade biométrica com a foto enviada.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Enlarged Side-by-Side Forensic Comparison Lightbox */}
      {compareModal && selectedImage && (
        <div
          className="fixed inset-0 z-[9999] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setCompareModal(null)}
        >
          <div
            className="bg-[#0F0F12] border border-cyan-500/40 rounded-lg max-w-5xl w-full p-5 shadow-2xl space-y-4 font-mono max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <div>
                <h4 className="text-xs font-black uppercase text-cyan-300 tracking-wider">
                  Comparador Forense Lado a Lado — {compareModal.candidate.nome_completo} (&quot;{compareModal.candidate.vulgo}&quot;)
                </h4>
                <p className="text-[10px] text-zinc-400 font-sans mt-0.5">
                  Score Biométrico: {Math.round(compareModal.candidate.score_similaridade_facial)}% • {getVereditoBadge(compareModal.candidate.veredito_tecnico, compareModal.candidate.score_similaridade_facial).label}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCompareModal(null)}
                className="p-1.5 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-black border border-cyan-500/40 rounded p-2 flex flex-col items-center">
                <span className="text-[10px] text-cyan-400 font-bold uppercase mb-2">
                  IMAGEM DE CONSULTA (ENTRADA)
                </span>
                <img
                  src={selectedImage}
                  alt="Imagem de consulta"
                  className="max-h-[420px] w-auto object-contain rounded"
                />
              </div>

              <div className="bg-black border border-amber-500/40 rounded p-2 flex flex-col items-center">
                <span className="text-[10px] text-amber-400 font-bold uppercase mb-2">
                  ACERVO 35º BPM — {compareModal.activeRefLabel}
                </span>
                <img
                  src={compareModal.activeRefUrl || compareModal.candidate.suspect_details?.foto_url}
                  alt="Foto oficial do banco"
                  className="max-h-[420px] w-auto object-contain rounded"
                />
              </div>
            </div>

            {/* Switch between Main Photo & Gallery Photos (Tattoos / Scars / Profile) */}
            {compareModal.candidate.suspect_details && (
              <div className="space-y-2">
                <span className="text-[10px] text-zinc-400 uppercase font-bold block">
                  Selecionar Foto de Referência do Prontuário (Rosto / Perfil / Tatuagens / Cicatrizes):
                </span>
                <div className="flex flex-wrap gap-2">
                  {compareModal.candidate.suspect_details.foto_url && (
                    <button
                      type="button"
                      onClick={() =>
                        setCompareModal({
                          ...compareModal,
                          activeRefUrl: compareModal.candidate.suspect_details!.foto_url,
                          activeRefLabel: 'Foto Principal (Rosto)',
                        })
                      }
                      className={`flex items-center gap-2 p-1.5 rounded border text-left cursor-pointer ${
                        compareModal.activeRefUrl === compareModal.candidate.suspect_details.foto_url
                          ? 'border-amber-400 bg-amber-950/30'
                          : 'border-zinc-800 bg-zinc-900'
                      }`}
                    >
                      <img
                        src={compareModal.candidate.suspect_details.foto_url}
                        alt="Principal"
                        className="w-10 h-10 object-cover rounded"
                      />
                      <span className="text-[10px] text-zinc-200 font-bold pr-1">Principal</span>
                    </button>
                  )}

                  {(compareModal.candidate.suspect_details.galeria_fotos || []).map((g, gi) => (
                    <button
                      key={g.id || gi}
                      type="button"
                      onClick={() =>
                        setCompareModal({
                          ...compareModal,
                          activeRefUrl: g.url,
                          activeRefLabel: `${g.tipo || 'GALERIA'}${g.descricao ? ` — ${g.descricao}` : ''}`,
                        })
                      }
                      className={`flex items-center gap-2 p-1.5 rounded border text-left cursor-pointer ${
                        compareModal.activeRefUrl === g.url
                          ? 'border-amber-400 bg-amber-950/30'
                          : 'border-zinc-800 bg-zinc-900'
                      }`}
                    >
                      <img src={g.url} alt={g.tipo || 'Galeria'} className="w-10 h-10 object-cover rounded" />
                      <div className="pr-1">
                        <span className="text-[10px] text-amber-300 font-bold block">{g.tipo || 'FOTO'}</span>
                        {g.descricao && (
                          <span className="text-[9px] text-zinc-400 block max-w-[140px] truncate">{g.descricao}</span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default FacialRecognitionModule;
