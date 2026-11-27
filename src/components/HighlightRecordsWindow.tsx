import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { User } from 'firebase/auth';
import {
  FileSpreadsheet,
  Search,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  MapPin,
  Users,
  BarChart3,
  Database,
  Link2,
  BrainCircuit,
  UserPlus,
  Filter,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Trash2,
  Plus,
  X,
  ShieldAlert,
  Flame,
  Crosshair,
  SlidersHorizontal,
  UploadCloud,
  LogOut,
  CheckSquare,
  Square,
  Calendar,
  FileText,
  Sparkles,
  Lock,
  Layers,
} from 'lucide-react';
import {
  CategoriaDestaque,
  RegistroPolicialDestaque,
  SheetColumnMapping,
  GoogleSheetsSyncConfig,
  OcorrenciaCriminal,
  EnderecoAtuacao,
  GangAreaZone,
} from '../types';
import {
  initGoogleSheetsAuth,
  googleSheetsSignIn,
  getGoogleAccessToken,
  googleSheetsSignOut,
  extractSpreadsheetId,
  fetchSpreadsheetMetadata,
  fetchSheetValues,
  detectHeaderRowIndex,
  autoDetectColumnMapping,
  parseSheetRowsToDestaques,
  parseCsvToMatrix,
  repairMojibake,
  classifyCrimeCategory,
  parseInvolvedNames,
  EMPTY_COLUMN_MAPPING,
  SpreadsheetMetadata,
} from '../services/googleSheetsAuth';
import {
  subscribeToRegistrosDestaque,
  saveRegistroDestaque,
  saveRegistrosDestaqueBatch,
  removeRegistroDestaque,
  fetchGoogleSheetsConfig,
  saveGoogleSheetsConfig,
} from '../services/firestoreService';
import {
  persistOccurrenceToFirebase,
  linkOccurrenceToSuspectInFirebase,
} from '../services/firebaseSync';
import { db } from '../backend/db';

interface HighlightRecordsWindowProps {
  suspects: any[];
  occurrences: OcorrenciaCriminal[];
  addresses: EnderecoAtuacao[];
  gangAreas: GangAreaZone[];
  isAdmin: boolean;
  onRequireAdmin: (actionTitle: string, callback: () => void) => void;
  onRefreshTelemetry: () => void;
  onSelectSuspect: (suspectId: string) => void;
  onSendToTriageAI: (narrative: string) => void;
  onQuickCreateSuspect: (prefill: {
    nome_completo: string;
    bairro?: string;
    municipio?: string;
    numero_bo?: string;
    tipificacao?: string;
  }) => void;
  onFocusMapCoords?: (coords: { lat: number; lng: number }) => void;
}

const CATEGORY_META: Record<
  CategoriaDestaque,
  {
    label: string;
    shortLabel: string;
    badgeClass: string;
    barColor: string;
    dotColor: string;
  }
> = {
  HOMICIDIO: {
    label: 'Homicídios / CVLI',
    shortLabel: 'Homicídio',
    badgeClass: 'bg-red-950/80 text-red-300 border-red-700/70',
    barColor: '#EF4444',
    dotColor: 'bg-red-500',
  },
  ROUBO: {
    label: 'Roubos',
    shortLabel: 'Roubo',
    badgeClass: 'bg-orange-950/80 text-orange-300 border-orange-700/70',
    barColor: '#F97316',
    dotColor: 'bg-orange-500',
  },
  FURTO: {
    label: 'Furtos',
    shortLabel: 'Furto',
    badgeClass: 'bg-amber-950/80 text-amber-300 border-amber-700/70',
    barColor: '#EAB308',
    dotColor: 'bg-amber-400',
  },
  TRAFICO: {
    label: 'Tráfico de Drogas',
    shortLabel: 'Tráfico',
    badgeClass: 'bg-purple-950/80 text-purple-300 border-purple-700/70',
    barColor: '#A855F7',
    dotColor: 'bg-purple-500',
  },
  PORTE_ARMA: {
    label: 'Arma de Fogo / Porte / Posse',
    shortLabel: 'Arma de Fogo',
    badgeClass: 'bg-rose-950/80 text-rose-300 border-rose-700/70',
    barColor: '#F43F5E',
    dotColor: 'bg-rose-500',
  },
  RECEPTACAO: {
    label: 'Receptação',
    shortLabel: 'Receptação',
    badgeClass: 'bg-pink-950/80 text-pink-300 border-pink-700/70',
    barColor: '#EC4899',
    dotColor: 'bg-pink-500',
  },
  VEICULO_LOCALIZADO: {
    label: 'Veículo Localizado / Recuperado',
    shortLabel: 'Veíc. Localizado',
    badgeClass: 'bg-emerald-950/80 text-emerald-300 border-emerald-700/70',
    barColor: '#10B981',
    dotColor: 'bg-emerald-400',
  },
  VEICULO_ADULTERADO: {
    label: 'Veículo Adulterado / Clonado',
    shortLabel: 'Veíc. Adulterado',
    badgeClass: 'bg-cyan-950/80 text-cyan-300 border-cyan-700/70',
    barColor: '#06B6D4',
    dotColor: 'bg-cyan-400',
  },
  OPERACAO: {
    label: 'Operações Policiais',
    shortLabel: 'Operação',
    badgeClass: 'bg-sky-950/80 text-sky-300 border-sky-700/70',
    barColor: '#38BDF8',
    dotColor: 'bg-sky-400',
  },
  OUTROS: {
    label: 'Outros Destaques',
    shortLabel: 'Outros',
    badgeClass: 'bg-slate-800/80 text-slate-300 border-slate-600/70',
    barColor: '#94A3B8',
    dotColor: 'bg-slate-400',
  },
};

const ALL_CATEGORIES: CategoriaDestaque[] = [
  'HOMICIDIO',
  'ROUBO',
  'FURTO',
  'TRAFICO',
  'PORTE_ARMA',
  'RECEPTACAO',
  'VEICULO_LOCALIZADO',
  'VEICULO_ADULTERADO',
  'OPERACAO',
  'OUTROS',
];

const MAPPING_FIELD_LABELS: Array<{ key: keyof SheetColumnMapping; label: string; hint: string }> = [
  { key: 'numero_bo', label: 'Nº REDS / Ocorrência', hint: 'numero_ocorrencia / B.O.' },
  { key: 'data_fato', label: 'Data/Hora do Fato', hint: 'data_hora_fato ou Data' },
  { key: 'hora_fato', label: 'Hora / Turno', hint: 'Opcional (extraída de data_hora_fato)' },
  { key: 'natureza_original', label: 'Natureza Principal', hint: 'natureza_descricao' },
  { key: 'natureza_consumado', label: 'Consumado / Tentado', hint: 'natureza_consumado' },
  { key: 'natureza_secundaria', label: 'Natureza Secundária', hint: 'natureza_secundaria1_descricao' },
  { key: 'bairro', label: 'Bairro / Comunidade', hint: 'nome_bairro (ranking de regiões)' },
  { key: 'logradouro', label: 'Logradouro / Rua', hint: 'logradouro_nome' },
  { key: 'numero_endereco', label: 'Número do Imóvel', hint: 'numero_endereco' },
  { key: 'municipio', label: 'Município', hint: 'nome_municipio' },
  { key: 'regiao_cia', label: 'Companhia / Área Militar', hint: 'unidade_area_militar_nome' },
  { key: 'envolvidos_raw', label: 'Autores / Envolvidos / Vulgos', hint: 'Opcional (extraído também do histórico)' },
  { key: 'vitimas', label: 'Vítimas', hint: 'Opcional (extraído também do histórico)' },
  { key: 'armas_apreendidas', label: 'Armas / Calibres', hint: 'Opcional (extraído também do histórico)' },
  { key: 'drogas_apreendidas', label: 'Drogas / Entorpecentes', hint: 'Opcional (extraído também do histórico)' },
  { key: 'veiculos', label: 'Veículos / Placas', hint: 'Opcional (extraído também do histórico)' },
  { key: 'modus_operandi', label: 'Modus Operandi', hint: 'Opcional' },
  { key: 'resumo_fato', label: 'Histórico da Ocorrência', hint: 'historico_ocorrencia' },
  { key: 'status_prisao', label: 'Situação / Prisão', hint: 'Flagrante, Em Apuração...' },
  { key: 'equipe_responsavel', label: 'Unidade Responsável / Equipe', hint: 'unidade_responsavel_registro_nome' },
  { key: 'relator_nome', label: 'Relator do REDS', hint: 'relator_nome' },
  { key: 'latitude', label: 'Latitude', hint: 'numero_latitude' },
  { key: 'longitude', label: 'Longitude', hint: 'numero_longitude' },
];

const SANTA_LUZIA_CANONICAL_BAIRROS: Record<string, string> = {
  'sao benedito': 'São Benedito',
  'tres coracoes': 'Três Corações',
  'vila nova esperanca': 'Vila Nova Esperança',
  'vila iris': 'Vila Íris',
  'sao cosme': 'São Cosme',
  'santa rita de cassia': 'Santa Rita de Cássia',
  'chacara santa ines': 'Chácara Santa Inês',
  'chacaras del rey': 'Chácaras Del Rey',
  'corrego das calcadas': 'Córrego das Calçadas',
  'dona rosarinha': 'Dona Rosarinha',
  'industrial americano': 'Industrial Americano',
  'bom destino': 'Bom Destino',
  'bela vista': 'Bela Vista',
  'padre miguel': 'Padre Miguel',
  'santa matilde': 'Santa Matilde',
  'palmital': 'Palmital',
  'baronesa': 'Baronesa',
  'cristina': 'Cristina',
  'bonanza': 'Bonanza',
  'imperial': 'Imperial',
};

function normalizeText(str: string): string {
  return repairMojibake(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeBairroKey(bairro: string): string {
  const repaired = repairMojibake(bairro || '');
  const n = normalizeText(repaired);
  if (!n || n === 'nao informado' || n === 'n/i' || n === '-') return 'Não Informado';
  if (SANTA_LUZIA_CANONICAL_BAIRROS[n]) {
    return SANTA_LUZIA_CANONICAL_BAIRROS[n];
  }
  return repaired
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((w) => (w.length <= 2 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');
}

function parseDateSortable(dateStr: string): number {
  if (!dateStr) return 0;
  const br = dateStr.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (br) {
    const day = Number(br[1]);
    const month = Number(br[2]) - 1;
    const year = Number(br[3].length === 2 ? `20${br[3]}` : br[3]);
    return new Date(year, month, day).getTime();
  }
  const iso = Date.parse(dateStr);
  return Number.isFinite(iso) ? iso : 0;
}

interface MatchedSuspectHit {
  suspect: any;
  matchType: 'DIRETO' | 'TERRITORIAL';
  reason: string;
}

export const HighlightRecordsWindow: React.FC<HighlightRecordsWindowProps> = ({
  suspects,
  occurrences,
  addresses,
  gangAreas,
  isAdmin,
  onRequireAdmin,
  onRefreshTelemetry,
  onSelectSuspect,
  onSendToTriageAI,
  onQuickCreateSuspect,
  onFocusMapCoords,
}) => {
  // Sub-views
  const [subView, setSubView] = useState<'pesquisa' | 'infratores' | 'regioes'>('pesquisa');

  // Persisted highlight records from Firestore
  const [records, setRecords] = useState<RegistroPolicialDestaque[]>([]);
  const [isLoadingRecords, setIsLoadingRecords] = useState(true);

  // Google Sheets OAuth state
  const [needsAuth, setNeedsAuth] = useState(true);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Google Sheets connector panel state
  const [isSheetsPanelOpen, setIsSheetsPanelOpen] = useState(false);
  const [sheetUrlInput, setSheetUrlInput] = useState('');
  const [savedConfig, setSavedConfig] = useState<GoogleSheetsSyncConfig | null>(null);
  const [sheetMeta, setSheetMeta] = useState<SpreadsheetMetadata | null>(null);
  const [selectedTabs, setSelectedTabs] = useState<string[]>([]);
  const [previewHeaders, setPreviewHeaders] = useState<string[]>([]);
  const [previewSampleRows, setPreviewSampleRows] = useState<string[][]>([]);
  const [columnMapping, setColumnMapping] = useState<SheetColumnMapping>({ ...EMPTY_COLUMN_MAPPING });
  const [showMappingEditor, setShowMappingEditor] = useState(false);
  const [syncMode, setSyncMode] = useState<'merge' | 'replace'>('merge');
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(true);
  const [autoSyncIntervalMinutes, setAutoSyncIntervalMinutes] = useState<number>(5);
  const [syncAllTabs, setSyncAllTabs] = useState<boolean>(true);
  const [isFetchingMeta, setIsFetchingMeta] = useState(false);
  const [isSyncingSheets, setIsSyncingSheets] = useState(false);

  // Refs for leak-free continuous background sync
  const recordsRef = useRef<RegistroPolicialDestaque[]>([]);
  const isSyncingRef = useRef<boolean>(false);
  const lastAutoCheckRef = useRef<number>(0);
  const savedConfigRef = useRef<GoogleSheetsSyncConfig | null>(null);
  const columnMappingRef = useRef<SheetColumnMapping>({ ...EMPTY_COLUMN_MAPPING });
  const selectedTabsRef = useRef<string[]>([]);
  const syncAllTabsRef = useRef<boolean>(true);
  const autoSyncIntervalRef = useRef<number>(5);
  const syncModeRef = useRef<'merge' | 'replace'>('merge');

  useEffect(() => { recordsRef.current = records; }, [records]);
  useEffect(() => { savedConfigRef.current = savedConfig; }, [savedConfig]);
  useEffect(() => { columnMappingRef.current = columnMapping; }, [columnMapping]);
  useEffect(() => { selectedTabsRef.current = selectedTabs; }, [selectedTabs]);
  useEffect(() => { syncAllTabsRef.current = syncAllTabs; }, [syncAllTabs]);
  useEffect(() => { autoSyncIntervalRef.current = autoSyncIntervalMinutes; }, [autoSyncIntervalMinutes]);
  useEffect(() => { syncModeRef.current = syncMode; }, [syncMode]);

  // Feedback banner
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  // Search & Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<CategoriaDestaque | 'ALL'>('ALL');
  const [selectedTabFilter, setSelectedTabFilter] = useState<string>('ALL');
  const [selectedBairroFilter, setSelectedBairroFilter] = useState<string>('ALL');
  const [selectedCiaFilter, setSelectedCiaFilter] = useState<string>('ALL');
  const [onlyMatchedSuspects, setOnlyMatchedSuspects] = useState(false);
  const [onlyPendingFeed, setOnlyPendingFeed] = useState(false);
  const [expandedRecordId, setExpandedRecordId] = useState<string | null>(null);
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<string>>(new Set());

  // Manual entry modal
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [manualForm, setManualForm] = useState({
    numero_bo: '',
    data_fato: new Date().toLocaleDateString('pt-BR'),
    hora_fato: '',
    natureza_original: '',
    categoria: 'ROUBO' as CategoriaDestaque,
    bairro: '',
    logradouro: '',
    municipio: 'Santa Luzia',
    regiao_cia: '',
    envolvidos_raw: '',
    vitimas: '',
    armas_apreendidas: '',
    drogas_apreendidas: '',
    veiculos: '',
    modus_operandi: '',
    resumo_fato: '',
    status_prisao: '',
    equipe_responsavel: '',
  });

  // Delete confirmation modal (in-app dialog, never window.confirm)
  const [recordPendingDelete, setRecordPendingDelete] = useState<RegistroPolicialDestaque | null>(null);

  // Feeding progress
  const [isFeedingApp, setIsFeedingApp] = useState(false);

  const showToast = (type: 'success' | 'error' | 'info', message: string) => {
    setFeedback({ type, message });
    setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, 6000);
  };

  // Initialize Google Sheets Firebase Auth listener + Firestore subscriptions
  useEffect(() => {
    const unsubAuth = initGoogleSheetsAuth(
      (user) => {
        setGoogleUser(user);
        setNeedsAuth(false);
      },
      () => {
        setGoogleUser(null);
        setNeedsAuth(true);
      }
    );

    const unsubRecords = subscribeToRegistrosDestaque(
      (list) => {
        const sorted = [...list].sort((a, b) => {
          const da = parseDateSortable(a.data_fato);
          const dbTime = parseDateSortable(b.data_fato);
          if (dbTime !== da) return dbTime - da;
          return (b.sincronizado_em || '').localeCompare(a.sincronizado_em || '');
        });
        setRecords(sorted);
        setIsLoadingRecords(false);
      },
      () => {
        setIsLoadingRecords(false);
      }
    );

    fetchGoogleSheetsConfig().then((cfg) => {
      if (cfg) {
        setSavedConfig(cfg);
        setSheetUrlInput(cfg.spreadsheetUrl || cfg.spreadsheetId || '');
        if (Array.isArray(cfg.selectedTabs) && cfg.selectedTabs.length > 0) {
          setSelectedTabs(cfg.selectedTabs);
        }
        if (typeof cfg.autoSyncEnabled === 'boolean') {
          setAutoSyncEnabled(cfg.autoSyncEnabled);
        }
        if (typeof cfg.autoSyncIntervalMinutes === 'number' && cfg.autoSyncIntervalMinutes >= 1) {
          setAutoSyncIntervalMinutes(cfg.autoSyncIntervalMinutes);
        }
        if (typeof cfg.syncAllTabs === 'boolean') {
          setSyncAllTabs(cfg.syncAllTabs);
        }
        if (cfg.columnMapping) {
          setColumnMapping((prev) => ({ ...prev, ...cfg.columnMapping }));
        }
      }
    });

    return () => {
      unsubAuth();
      unsubRecords();
    };
  }, []);

  // ==========================================
  // CROSS-REFERENCING ENGINE
  // ==========================================

  // Pre-index suspects for fast cross-referencing
  const indexedSuspects = useMemo(() => {
    return (suspects || []).map((s) => {
      const fullNorm = normalizeText(s.nome_completo || '');
      const fullTokens = fullNorm.split(' ').filter((t) => t.length >= 3);
      const vulgoNorm = normalizeText(s.vulgo || '');
      const cpfDigits = (s.cpf || '').replace(/\D/g, '');
      const suspectAddresses = (addresses || []).filter((a) => a.infrator_id === s.id);
      const suspectBairros = new Set(
        suspectAddresses.map((a) => normalizeText(a.bairro || '')).filter((b) => b.length >= 3)
      );
      return {
        suspect: s,
        fullNorm,
        fullTokens,
        vulgoNorm,
        cpfDigits,
        suspectBairros,
      };
    });
  }, [suspects, addresses]);

  // Map every record ID to matched suspects
  const recordMatchesMap = useMemo(() => {
    const map = new Map<string, MatchedSuspectHit[]>();

    for (const rec of records) {
      const hits: MatchedSuspectHit[] = [];
      const seenIds = new Set<string>();
      const involvedNormList = (rec.envolvidos_nomes || []).map((n) => normalizeText(n)).filter(Boolean);
      const fullSearchBlob = normalizeText(
        `${rec.envolvidos_raw || ''} ${rec.resumo_fato || ''} ${rec.modus_operandi || ''}`
      );
      const rawDigits = `${rec.envolvidos_raw || ''} ${rec.resumo_fato || ''}`.replace(/\D/g, '');
      const recBairroNorm = normalizeText(rec.bairro || '');

      for (const idx of indexedSuspects) {
        let directReason = '';

        // 1. CPF match
        if (idx.cpfDigits.length === 11 && rawDigits.includes(idx.cpfDigits)) {
          directReason = 'CPF identificado no registro';
        }

        // 2. Full name or strong multi-token name match in involved list or narrative
        if (!directReason && idx.fullNorm.length >= 5) {
          if (
            involvedNormList.some(
              (inv) =>
                inv === idx.fullNorm ||
                (inv.length >= 6 && (idx.fullNorm.includes(inv) || inv.includes(idx.fullNorm)))
            )
          ) {
            directReason = 'Nome completo nos envolvidos';
          } else if (fullSearchBlob.includes(idx.fullNorm)) {
            directReason = 'Nome citado no histórico';
          } else if (idx.fullTokens.length >= 2) {
            // Match first + last (or >=2 distinctive tokens) inside an involved name entry
            const matchedInv = involvedNormList.find((inv) => {
              const invTokens = inv.split(' ').filter((t) => t.length >= 3);
              if (invTokens.length < 2) return false;
              const overlap = invTokens.filter((t) => idx.fullTokens.includes(t));
              return overlap.length >= 2;
            });
            if (matchedInv) {
              directReason = 'Correspondência nominal nos envolvidos';
            }
          }
        }

        // 3. Vulgo (alias) match
        if (!directReason && idx.vulgoNorm.length >= 3 && !/^(sem vulgo|nao informado|n\/a)$/.test(idx.vulgoNorm)) {
          const escaped = idx.vulgoNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const wordRegex = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
          if (involvedNormList.some((inv) => wordRegex.test(inv))) {
            directReason = `Vulgo "${idx.suspect.vulgo}" nos envolvidos`;
          } else if (idx.vulgoNorm.length >= 4 && wordRegex.test(fullSearchBlob)) {
            directReason = `Vulgo "${idx.suspect.vulgo}" citado no fato`;
          }
        }

        if (directReason) {
          seenIds.add(idx.suspect.id);
          hits.push({
            suspect: idx.suspect,
            matchType: 'DIRETO',
            reason: directReason,
          });
          continue;
        }

        // 4. Territorial cross-match (only if same bairro and high/extreme danger or active warrant, capped later)
        if (
          recBairroNorm.length >= 3 &&
          recBairroNorm !== 'nao informado' &&
          idx.suspectBairros.has(recBairroNorm)
        ) {
          seenIds.add(idx.suspect.id);
          hits.push({
            suspect: idx.suspect,
            matchType: 'TERRITORIAL',
            reason: `Atuação mapeada no bairro ${rec.bairro}`,
          });
        }
      }

      // Sort: direct matches first, then territorial (prioritizing active warrants)
      hits.sort((a, b) => {
        if (a.matchType !== b.matchType) return a.matchType === 'DIRETO' ? -1 : 1;
        return Number(!!b.suspect.status_mandado_prisao) - Number(!!a.suspect.status_mandado_prisao);
      });

      map.set(rec.id, hits);
    }

    return map;
  }, [records, indexedSuspects]);

  // Unique normalized bairros for filter dropdown (accent-insensitive deduplication)
  const uniqueBairros = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of records) {
      const b = normalizeBairroKey(r.bairro);
      counts.set(b, (counts.get(b) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [records]);

  // Unique Companhias / Setores PM
  const uniqueCias = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of records) {
      const c = (r.regiao_cia || '').trim() || 'Não Informada';
      counts.set(c, (counts.get(c) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [records]);

  // Unique Sheets tabs (janelas/folhas da planilha)
  const uniqueTabs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of records) {
      const tab = (r.fonte_aba || '').trim();
      if (!tab) continue;
      counts.set(tab, (counts.get(tab) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [records]);

  // Category counts
  const categoryCounts = useMemo(() => {
    const counts: Record<CategoriaDestaque, number> = {
      HOMICIDIO: 0,
      ROUBO: 0,
      FURTO: 0,
      TRAFICO: 0,
      PORTE_ARMA: 0,
      RECEPTACAO: 0,
      VEICULO_LOCALIZADO: 0,
      VEICULO_ADULTERADO: 0,
      OPERACAO: 0,
      OUTROS: 0,
    };
    for (const r of records) {
      if (counts[r.categoria] !== undefined) {
        counts[r.categoria]++;
      } else {
        counts.OUTROS++;
      }
    }
    return counts;
  }, [records]);

  // Filtered records for Pesquisa tab
  const filteredRecords = useMemo(() => {
    const q = normalizeText(searchQuery);
    return records.filter((rec) => {
      if (selectedCategory !== 'ALL' && rec.categoria !== selectedCategory) return false;
      if (selectedTabFilter !== 'ALL' && (rec.fonte_aba || '').trim() !== selectedTabFilter) return false;
      if (selectedBairroFilter !== 'ALL' && normalizeBairroKey(rec.bairro) !== selectedBairroFilter) {
        return false;
      }
      if (selectedCiaFilter !== 'ALL') {
        const recCia = (rec.regiao_cia || '').trim() || 'Não Informada';
        if (recCia !== selectedCiaFilter) return false;
      }
      if (onlyMatchedSuspects) {
        const hits = recordMatchesMap.get(rec.id) || [];
        if (!hits.some((h) => h.matchType === 'DIRETO')) return false;
      }
      if (onlyPendingFeed && rec.alimentado_no_app) return false;

      if (q) {
        const haystack = normalizeText(
          [
            rec.numero_bo,
            rec.data_fato,
            rec.natureza_original,
            CATEGORY_META[rec.categoria]?.label,
            rec.bairro,
            rec.logradouro,
            rec.municipio,
            rec.regiao_cia,
            rec.envolvidos_raw,
            rec.vitimas,
            rec.armas_apreendidas,
            rec.drogas_apreendidas,
            rec.veiculos,
            rec.modus_operandi,
            rec.resumo_fato,
            rec.status_prisao,
            rec.equipe_responsavel,
            rec.fonte_aba,
          ].join(' ')
        );
        const terms = q.split(' ').filter(Boolean);
        if (!terms.every((t) => haystack.includes(t))) return false;
      }
      return true;
    });
  }, [
    records,
    searchQuery,
    selectedCategory,
    selectedTabFilter,
    selectedBairroFilter,
    selectedCiaFilter,
    onlyMatchedSuspects,
    onlyPendingFeed,
    recordMatchesMap,
  ]);

  // Analytics 1: Suspect cross-referencing leaderboard (registered + unregistered recurring names)
  const suspectCrossAnalytics = useMemo(() => {
    const registeredMap = new Map<
      string,
      {
        suspect: any;
        directRecords: RegistroPolicialDestaque[];
        territorialCount: number;
        categories: Set<CategoriaDestaque>;
        bairros: Set<string>;
      }
    >();

    const unregisteredMap = new Map<
      string,
      {
        displayName: string;
        records: RegistroPolicialDestaque[];
        categories: Set<CategoriaDestaque>;
        bairros: Set<string>;
      }
    >();

    for (const rec of records) {
      const hits = recordMatchesMap.get(rec.id) || [];
      const directHits = hits.filter((h) => h.matchType === 'DIRETO');
      const territorialHits = hits.filter((h) => h.matchType === 'TERRITORIAL');

      for (const hit of directHits) {
        const entry = registeredMap.get(hit.suspect.id) || {
          suspect: hit.suspect,
          directRecords: [],
          territorialCount: 0,
          categories: new Set<CategoriaDestaque>(),
          bairros: new Set<string>(),
        };
        entry.directRecords.push(rec);
        entry.categories.add(rec.categoria);
        if (rec.bairro) entry.bairros.add(normalizeBairroKey(rec.bairro));
        registeredMap.set(hit.suspect.id, entry);
      }

      for (const hit of territorialHits) {
        const entry = registeredMap.get(hit.suspect.id);
        if (entry) {
          entry.territorialCount++;
        }
      }

      // Check which involved names in this record did NOT match any registered suspect
      for (const rawName of rec.envolvidos_nomes || []) {
        const normName = normalizeText(rawName);
        if (normName.length < 3) continue;
        const matchedRegistered = directHits.some((h) => {
          const fn = normalizeText(h.suspect.nome_completo || '');
          const vn = normalizeText(h.suspect.vulgo || '');
          return (
            (fn && (fn.includes(normName) || normName.includes(fn))) ||
            (vn.length >= 3 && normName.includes(vn))
          );
        });
        if (!matchedRegistered) {
          const entry = unregisteredMap.get(normName) || {
            displayName: rawName.trim(),
            records: [],
            categories: new Set<CategoriaDestaque>(),
            bairros: new Set<string>(),
          };
          entry.records.push(rec);
          entry.categories.add(rec.categoria);
          if (rec.bairro) entry.bairros.add(normalizeBairroKey(rec.bairro));
          unregisteredMap.set(normName, entry);
        }
      }
    }

    const registeredRanking = Array.from(registeredMap.values()).sort(
      (a, b) => b.directRecords.length - a.directRecords.length
    );

    const unregisteredRanking = Array.from(unregisteredMap.values()).sort(
      (a, b) => b.records.length - a.records.length
    );

    return {
      registeredRanking,
      unregisteredRanking,
      totalDirectMatchedRecords: records.filter((r) =>
        (recordMatchesMap.get(r.id) || []).some((h) => h.matchType === 'DIRETO')
      ).length,
    };
  }, [records, recordMatchesMap]);

  // Analytics 2: Regional Crime Hotspots Ranking
  const regionHotspots = useMemo(() => {
    const map = new Map<
      string,
      {
        bairro: string;
        municipios: Set<string>;
        regioesCia: Set<string>;
        total: number;
        byCategory: Record<CategoriaDestaque, number>;
        armasCount: number;
        drogasCount: number;
        directSuspectIds: Set<string>;
        localSuspectsCount: number;
        factions: Set<string>;
      }
    >();

    for (const rec of records) {
      const bKey = normalizeBairroKey(rec.bairro);
      const entry = map.get(bKey) || {
        bairro: bKey,
        municipios: new Set<string>(),
        regioesCia: new Set<string>(),
        total: 0,
        byCategory: {
          HOMICIDIO: 0,
          ROUBO: 0,
          FURTO: 0,
          TRAFICO: 0,
          PORTE_ARMA: 0,
          RECEPTACAO: 0,
          VEICULO_LOCALIZADO: 0,
          VEICULO_ADULTERADO: 0,
          OPERACAO: 0,
          OUTROS: 0,
        },
        armasCount: 0,
        drogasCount: 0,
        directSuspectIds: new Set<string>(),
        localSuspectsCount: 0,
        factions: new Set<string>(),
      };

      entry.total++;
      entry.byCategory[rec.categoria] = (entry.byCategory[rec.categoria] || 0) + 1;
      if (rec.municipio) entry.municipios.add(rec.municipio.trim());
      if (rec.regiao_cia) entry.regioesCia.add(rec.regiao_cia.trim());
      if (rec.armas_apreendidas && rec.armas_apreendidas.trim()) entry.armasCount++;
      if (rec.drogas_apreendidas && rec.drogas_apreendidas.trim()) entry.drogasCount++;

      const hits = recordMatchesMap.get(rec.id) || [];
      hits
        .filter((h) => h.matchType === 'DIRETO')
        .forEach((h) => {
          entry.directSuspectIds.add(h.suspect.id);
          if (h.suspect.gangue_faccao && !/sem facc|nao inform/i.test(h.suspect.gangue_faccao)) {
            entry.factions.add(h.suspect.gangue_faccao);
          }
        });

      map.set(bKey, entry);
    }

    // Enrich with territorial suspects and gang areas matching the bairro name
    for (const entry of map.values()) {
      const bNorm = normalizeText(entry.bairro);
      if (bNorm === 'nao informado') continue;

      const localSuspectSet = new Set<string>();
      for (const idx of indexedSuspects) {
        if (idx.suspectBairros.has(bNorm)) {
          localSuspectSet.add(idx.suspect.id);
          if (idx.suspect.gangue_faccao && !/sem facc|nao inform/i.test(idx.suspect.gangue_faccao)) {
            entry.factions.add(idx.suspect.gangue_faccao);
          }
        }
      }
      entry.localSuspectsCount = localSuspectSet.size;

      for (const gz of gangAreas || []) {
        const gzText = normalizeText(`${gz.name} ${gz.gangName || ''} ${gz.description || ''}`);
        if (gzText.includes(bNorm)) {
          entry.factions.add(gz.gangName || gz.name);
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [records, recordMatchesMap, indexedSuspects, gangAreas]);

  // Summary metrics
  const fedToAppCount = useMemo(() => records.filter((r) => r.alimentado_no_app).length, [records]);
  const topRegion = regionHotspots.find((r) => r.bairro !== 'Não Informado') || regionHotspots[0] || null;
  const topCategory = useMemo(() => {
    let best: CategoriaDestaque | null = null;
    let max = 0;
    for (const cat of ALL_CATEGORIES) {
      if (categoryCounts[cat] > max) {
        max = categoryCounts[cat];
        best = cat;
      }
    }
    return best ? { category: best, count: max } : null;
  }, [categoryCounts]);

  // ==========================================
  // GOOGLE SHEETS HANDLERS
  // ==========================================

  const executeSheetsSync = useCallback(
    async (options?: {
      silent?: boolean;
      overrideTabs?: string[];
      overrideSpreadsheetInput?: string;
      closePanelOnSuccess?: boolean;
    }) => {
      const silent = Boolean(options?.silent);
      if (isSyncingRef.current) return;

      const cfg = savedConfigRef.current;
      const spreadsheetId = extractSpreadsheetId(
        options?.overrideSpreadsheetInput || sheetUrlInput || cfg?.spreadsheetId || ''
      );
      if (!spreadsheetId) {
        if (!silent) {
          setIsSheetsPanelOpen(true);
          showToast('error', 'Informe o link ou ID da planilha do Google Sheets primeiro.');
        }
        return;
      }

      const token = await getGoogleAccessToken();
      if (!token) {
        setNeedsAuth(true);
        if (!silent) {
          setIsSheetsPanelOpen(true);
          showToast('info', 'Conecte sua conta Google para puxar os dados da planilha.');
        }
        return;
      }

      isSyncingRef.current = true;
      setIsSyncingSheets(true);
      lastAutoCheckRef.current = Date.now();

      try {
        // Always refresh metadata in auto-sync so newly added tabs are picked up
        const meta = await fetchSpreadsheetMetadata(spreadsheetId, token);
        setSheetMeta(meta);

        const allAvailableTabs = meta.sheets.map((s) => s.title);
        const currentSelectedTabs =
          options?.overrideTabs && options.overrideTabs.length > 0
            ? options.overrideTabs
            : syncAllTabsRef.current
            ? allAvailableTabs
            : selectedTabsRef.current.filter((t) => allAvailableTabs.includes(t));

        const tabsToSync =
          currentSelectedTabs.length > 0 ? currentSelectedTabs : allAvailableTabs;

        if (tabsToSync.length === 0) {
          if (!silent) {
            showToast('error', 'Nenhuma aba encontrada na planilha para importar.');
          }
          return;
        }

        const allParsed: RegistroPolicialDestaque[] = [];
        const existingById = new Map(recordsRef.current.map((r) => [r.id, r]));
        const existingByBo = new Map<string, RegistroPolicialDestaque>();
        for (const r of recordsRef.current) {
          if (r.numero_bo && r.alimentado_no_app) {
            existingByBo.set(r.numero_bo.trim().toLowerCase(), r);
          }
        }
        const currentMapping = columnMappingRef.current;
        const tabSyncStats: Record<string, number> = {};
        const succeededTabs: string[] = [];
        const failedTabs: string[] = [];

        for (const tabTitle of tabsToSync) {
          try {
            const rows = await fetchSheetValues(spreadsheetId, tabTitle, token);
            if (!rows || rows.length < 2) {
              tabSyncStats[tabTitle] = 0;
              succeededTabs.push(tabTitle);
              continue;
            }

            const headerIdx = detectHeaderRowIndex(rows);
            const tabHeaders = (rows[headerIdx] || []).map((h) => repairMojibake((h || '').trim()));
            const tabAutoMap = autoDetectColumnMapping(tabHeaders);
            const tabMapping: SheetColumnMapping = { ...tabAutoMap };
            (Object.keys(currentMapping) as Array<keyof SheetColumnMapping>).forEach((k) => {
              if (currentMapping[k] && tabHeaders.includes(currentMapping[k])) {
                tabMapping[k] = currentMapping[k];
              }
            });

            const parsedTabRecords = parseSheetRowsToDestaques({
              rows,
              mapping: tabMapping,
              spreadsheetId,
              spreadsheetTitle: meta.title,
              sheetTitle: tabTitle,
              headerRowIndex: headerIdx,
            });

            tabSyncStats[tabTitle] = parsedTabRecords.length;
            succeededTabs.push(tabTitle);

            for (const rec of parsedTabRecords) {
              const prev =
                existingById.get(rec.id) ||
                existingByBo.get((rec.numero_bo || '').trim().toLowerCase());
              if (prev?.alimentado_no_app) {
                rec.alimentado_no_app = true;
                rec.ocorrencia_app_id = prev.ocorrencia_app_id;
                rec.infratores_vinculados_ids = prev.infratores_vinculados_ids;
              }
              allParsed.push(rec);
            }
          } catch (tabErr: any) {
            if (tabErr?.message === 'AUTH_EXPIRED') {
              throw tabErr;
            }
            console.warn(`Falha ao ler aba "${tabTitle}":`, tabErr);
            failedTabs.push(tabTitle);
          }
        }

        const dedupedMap = new Map<string, RegistroPolicialDestaque>();
        for (const r of allParsed) {
          dedupedMap.set(r.id, r);
        }
        const finalRecords = Array.from(dedupedMap.values());

        if (finalRecords.length === 0) {
          if (!silent) {
            showToast(
              'info',
              'Nenhum registro válido encontrado nas abas selecionadas. Verifique o cabeçalho e o mapeamento de colunas.'
            );
          }
          return;
        }

        // Compute diff so silent background sync only writes when rows were added, updated, or stale legacy IDs need cleanup
        let addedCount = 0;
        let updatedCount = 0;
        const recordsToWrite: RegistroPolicialDestaque[] = [];
        const validIds = new Set(finalRecords.map((r) => r.id));

        const hasStaleRecords = recordsRef.current.some(
          (r) =>
            r.fonte_planilha_id === spreadsheetId &&
            (!r.fonte_aba || succeededTabs.includes(r.fonte_aba)) &&
            !validIds.has(r.id)
        );

        for (const rec of finalRecords) {
          const prev = existingById.get(rec.id);
          if (!prev) {
            addedCount++;
            recordsToWrite.push(rec);
          } else if (
            prev.resumo_fato !== rec.resumo_fato ||
            prev.natureza_original !== rec.natureza_original ||
            prev.bairro !== rec.bairro ||
            prev.logradouro !== rec.logradouro ||
            prev.data_fato !== rec.data_fato ||
            prev.envolvidos_raw !== rec.envolvidos_raw ||
            prev.status_prisao !== rec.status_prisao ||
            prev.categoria !== rec.categoria ||
            prev.armas_apreendidas !== rec.armas_apreendidas ||
            prev.drogas_apreendidas !== rec.drogas_apreendidas ||
            prev.veiculos !== rec.veiculos
          ) {
            updatedCount++;
            recordsToWrite.push(rec);
          }
        }

        const effectiveSyncMode = silent ? 'merge' : syncModeRef.current;

        if (!silent || effectiveSyncMode === 'replace') {
          await saveRegistrosDestaqueBatch(
            finalRecords,
            effectiveSyncMode === 'replace' ? spreadsheetId : undefined,
            effectiveSyncMode === 'replace'
              ? undefined
              : {
                  spreadsheetId,
                  syncedTabs: succeededTabs,
                  validIds,
                }
          );
        } else if (recordsToWrite.length > 0 || hasStaleRecords) {
          await saveRegistrosDestaqueBatch(recordsToWrite, undefined, {
            spreadsheetId,
            syncedTabs: succeededTabs,
            validIds,
          });
        }

        const newConfig: GoogleSheetsSyncConfig = {
          spreadsheetId,
          spreadsheetUrl:
            (options?.overrideSpreadsheetInput || sheetUrlInput || cfg?.spreadsheetUrl || '').trim() ||
            `https://docs.google.com/spreadsheets/d/${spreadsheetId}`,
          spreadsheetTitle: meta.title,
          selectedTabs: tabsToSync,
          syncAllTabs: syncAllTabsRef.current,
          autoSyncEnabled,
          autoSyncIntervalMinutes: autoSyncIntervalRef.current,
          lastSyncAt: new Date().toISOString(),
          lastSyncCount: finalRecords.length,
          tabSyncStats,
          columnMapping: currentMapping,
        };

        if (!silent || recordsToWrite.length > 0 || hasStaleRecords || !cfg?.lastSyncAt) {
          await saveGoogleSheetsConfig(newConfig);
          setSavedConfig(newConfig);
        } else {
          setSavedConfig((prev) =>
            prev
              ? { ...prev, lastSyncAt: newConfig.lastSyncAt, lastSyncCount: finalRecords.length, tabSyncStats }
              : newConfig
          );
        }

        const tabsWithRecords = Object.entries(tabSyncStats).filter(([, c]) => c > 0).length;

        if (!silent) {
          const warnSuffix =
            failedTabs.length > 0 ? ` (Falha ao ler: ${failedTabs.join(', ')})` : '';
          showToast(
            failedTabs.length > 0 ? 'info' : 'success',
            `${finalRecords.length} registro${finalRecords.length === 1 ? '' : 's'} sincronizado${finalRecords.length === 1 ? '' : 's'} de ${tabsWithRecords}/${succeededTabs.length} aba(s) da planilha "${meta.title}"!${warnSuffix}`
          );
          if (options?.closePanelOnSuccess) {
            setIsSheetsPanelOpen(false);
          }
        } else if (addedCount > 0 || updatedCount > 0 || hasStaleRecords) {
          const parts: string[] = [];
          if (addedCount > 0) parts.push(`${addedCount} novo${addedCount === 1 ? '' : 's'}`);
          if (updatedCount > 0) parts.push(`${updatedCount} atualizado${updatedCount === 1 ? '' : 's'}`);
          showToast(
            'success',
            `Sincronização automática (${tabsWithRecords} abas): ${parts.length > 0 ? parts.join(' e ') + ' registro(s).' : `${finalRecords.length} registros atualizados.`}`
          );
        }
      } catch (err: any) {
        if (err?.message === 'AUTH_EXPIRED') {
          setNeedsAuth(true);
          if (!silent) {
            showToast('info', 'Sessão Google expirada. Faça login novamente para sincronizar.');
          }
        } else if (!silent) {
          showToast('error', err?.message || 'Falha ao sincronizar com o Google Sheets.');
        }
      } finally {
        isSyncingRef.current = false;
        setIsSyncingSheets(false);
      }
    },
    [sheetUrlInput, autoSyncEnabled]
  );

  // Continuous Auto-Sync: triggers on sign-in, tab focus, and periodic timer
  useEffect(() => {
    if (needsAuth || !autoSyncEnabled || !savedConfig?.spreadsheetId) return;

    const intervalMs = Math.max(1, autoSyncIntervalMinutes) * 60 * 1000;

    // Sync immediately on mount/auth if never synced recently
    const lastSyncMs = savedConfig.lastSyncAt ? Date.parse(savedConfig.lastSyncAt) : 0;
    const isStale = !lastSyncMs || Date.now() - lastSyncMs > Math.min(intervalMs, 60_000);
    if (isStale && Date.now() - lastAutoCheckRef.current > 15_000) {
      executeSheetsSync({ silent: true });
    }

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        executeSheetsSync({ silent: true });
      }
    }, intervalMs);

    const handleVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - lastAutoCheckRef.current > 60_000
      ) {
        executeSheetsSync({ silent: true });
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [needsAuth, autoSyncEnabled, autoSyncIntervalMinutes, savedConfig?.spreadsheetId, executeSheetsSync]);

  const handleToggleAutoSync = async (enabled: boolean, intervalMins?: number) => {
    const nextInterval = intervalMins ?? autoSyncIntervalMinutes;
    setAutoSyncEnabled(enabled);
    if (intervalMins !== undefined) setAutoSyncIntervalMinutes(nextInterval);

    if (savedConfig?.spreadsheetId) {
      const updated: GoogleSheetsSyncConfig = {
        ...savedConfig,
        autoSyncEnabled: enabled,
        autoSyncIntervalMinutes: nextInterval,
        syncAllTabs,
      };
      setSavedConfig(updated);
      try {
        await saveGoogleSheetsConfig(updated);
      } catch {
        // Non-blocking persistence
      }
    }
    showToast(
      'info',
      enabled
        ? `Sincronização automática ativada (a cada ${nextInterval} min e ao retornar à janela).`
        : 'Sincronização automática pausada. Use "Sincronizar Agora" quando desejar.'
    );
  };

  const handleGoogleSignIn = async () => {
    setIsLoggingIn(true);
    try {
      const res = await googleSheetsSignIn();
      if (res) {
        setGoogleUser(res.user);
        setNeedsAuth(false);
        showToast('success', `Conectado ao Google Sheets como ${res.user.email || res.user.displayName}.`);
      }
    } catch (err: any) {
      const msg =
        err?.code === 'auth/popup-closed-by-user'
          ? 'Janela de login do Google foi fechada antes da conclusão.'
          : err?.message || 'Não foi possível conectar com a conta Google.';
      showToast('error', msg);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await googleSheetsSignOut();
    setGoogleUser(null);
    setNeedsAuth(true);
    showToast('info', 'Conta Google desconectada.');
  };

  const handleLoadSpreadsheetMetadata = async () => {
    const spreadsheetId = extractSpreadsheetId(sheetUrlInput);
    if (!spreadsheetId) {
      showToast('error', 'Cole um link válido do Google Sheets ou o ID da planilha.');
      return;
    }

    const token = await getGoogleAccessToken();
    if (!token) {
      setNeedsAuth(true);
      showToast('info', 'Faça login com o Google para ler as abas da planilha.');
      return;
    }

    setIsFetchingMeta(true);
    try {
      const meta = await fetchSpreadsheetMetadata(spreadsheetId, token);
      setSheetMeta(meta);

      // Select ALL tabs by default whenever syncAllTabs is enabled (fixes partial 5-tab configs)
      const availableTitles = meta.sheets.map((s) => s.title);
      const validPrevious = selectedTabs.filter((t) => availableTitles.includes(t));
      const initialTabs =
        syncAllTabsRef.current || validPrevious.length === 0 ? availableTitles : validPrevious;
      setSelectedTabs(initialTabs);

      // Load header preview from first selected tab using smart header row detection
      if (initialTabs.length > 0) {
        const sampleValues = await fetchSheetValues(spreadsheetId, initialTabs[0], token);
        if (sampleValues.length > 0) {
          const headerIdx = detectHeaderRowIndex(sampleValues);
          const headers = (sampleValues[headerIdx] || []).map((h) => repairMojibake((h || '').trim()));
          setPreviewHeaders(headers);
          setPreviewSampleRows(sampleValues.slice(headerIdx + 1, headerIdx + 5));
          const detected = autoDetectColumnMapping(headers);
          setColumnMapping(() => {
            const merged = { ...detected };
            if (savedConfig?.spreadsheetId === spreadsheetId && savedConfig.columnMapping) {
              (Object.keys(merged) as Array<keyof SheetColumnMapping>).forEach((k) => {
                const savedCol = savedConfig.columnMapping?.[k];
                if (savedCol && headers.includes(savedCol)) {
                  merged[k] = savedCol;
                }
              });
            }
            return merged;
          });
        }
      }

      showToast(
        'success',
        `Planilha "${meta.title}" carregada (${meta.sheets.length} aba${meta.sheets.length === 1 ? '' : 's'} encontrada${meta.sheets.length === 1 ? '' : 's'}).`
      );
    } catch (err: any) {
      if (err?.message === 'AUTH_EXPIRED') {
        setNeedsAuth(true);
        showToast('info', 'Sua sessão do Google expirou. Clique em "Sign in with Google" novamente.');
      } else {
        showToast('error', err?.message || 'Erro ao carregar metadados da planilha.');
      }
    } finally {
      setIsFetchingMeta(false);
    }
  };

  const handleSyncFromGoogleSheets = (overrideTabs?: string[], skipAdminIfSameSource = false) => {
    const incomingId = extractSpreadsheetId(sheetUrlInput || savedConfig?.spreadsheetId || '');
    const isSameApprovedSource =
      skipAdminIfSameSource &&
      Boolean(savedConfig?.spreadsheetId) &&
      incomingId === savedConfig?.spreadsheetId &&
      syncMode !== 'replace';

    if (isSameApprovedSource) {
      executeSheetsSync({ overrideTabs, closePanelOnSuccess: true });
      return;
    }

    onRequireAdmin('Sincronizar Banco de Destaques com Google Sheets', async () => {
      await executeSheetsSync({ overrideTabs, closePanelOnSuccess: true });
    });
  };

  // Import directly from CSV text (either uploaded file or attached Santa Luzia 2026 sheet export)
  const importCsvContentToFirestore = async (
    csvText: string,
    sourceLabel: string,
    sourceId: string
  ) => {
    setIsSyncingSheets(true);
    try {
      const matrix = parseCsvToMatrix(csvText);
      if (matrix.length < 2) {
        showToast('error', 'O arquivo CSV não contém linhas de registros válidas.');
        return;
      }
      const headers = matrix[0].map((h) => repairMojibake((h || '').trim()));
      const autoMap = autoDetectColumnMapping(headers);
      const parsed = parseSheetRowsToDestaques({
        rows: matrix,
        mapping: autoMap,
        spreadsheetId: sourceId,
        spreadsheetTitle: sourceLabel,
        sheetTitle: 'Registros 2026',
      });

      const existingById = new Map(records.map((r) => [r.id, r]));
      for (const rec of parsed) {
        const prev = existingById.get(rec.id);
        if (prev?.alimentado_no_app) {
          rec.alimentado_no_app = true;
          rec.ocorrencia_app_id = prev.ocorrencia_app_id;
          rec.infratores_vinculados_ids = prev.infratores_vinculados_ids;
        }
      }

      const deduped = Array.from(new Map(parsed.map((r) => [r.id, r])).values());
      if (deduped.length === 0) {
        showToast('info', 'Nenhum registro válido encontrado no arquivo.');
        return;
      }

      await saveRegistrosDestaqueBatch(deduped);
      showToast(
        'success',
        `${deduped.length} registro(s) policial(is) importado(s) de "${sourceLabel}" com correção automática de acentuação e extração de inteligência!`
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Erro ao importar arquivo CSV.');
    } finally {
      setIsSyncingSheets(false);
    }
  };

  const handleImportAttachedSantaLuziaBase = () => {
    onRequireAdmin('Importar Planilha Anexada (Santa Luzia 2026)', async () => {
      try {
        const res = await fetch('/assets/aistudio/Registros_policiais_em_Santa_Luzia_2026_b5d554e3');
        if (!res.ok) throw new Error('Arquivo anexado não encontrado.');
        const text = await res.text();
        await importCsvContentToFirestore(
          text,
          'Registros Policiais Santa Luzia 2026 (REDS/PMMG)',
          'santa_luzia_2026_attached'
        );
      } catch (err: any) {
        showToast('error', err?.message || 'Erro ao carregar a base anexada.');
      }
    });
  };

  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    onRequireAdmin(`Importar CSV "${file.name}"`, async () => {
      const text = await file.text();
      await importCsvContentToFirestore(
        text,
        file.name.replace(/\.csv$/i, ''),
        `csv_${file.name.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 24)}`
      );
    });
  };

  // ==========================================
  // FEED RECORDS INTO MAIN APPLICATION DATABASE
  // ==========================================

  const resolveCoordsForRecord = (rec: RegistroPolicialDestaque): { lat: number; lng: number } => {
    if (rec.latitude && rec.longitude) {
      return { lat: Number(rec.latitude), lng: Number(rec.longitude) };
    }
    const bNorm = normalizeText(rec.bairro);
    if (bNorm && bNorm !== 'nao informado') {
      const addrMatch = (addresses || []).find(
        (a) => normalizeText(a.bairro || '') === bNorm && a.geom_ponto?.lat && a.geom_ponto?.lng
      );
      if (addrMatch) {
        // Small deterministic offset so markers don't stack identically
        const jitterLat = ((rec.id.charCodeAt(rec.id.length - 1) % 7) - 3) * 0.0004;
        const jitterLng = ((rec.id.charCodeAt(0) % 7) - 3) * 0.0004;
        return {
          lat: Number(addrMatch.geom_ponto.lat) + jitterLat,
          lng: Number(addrMatch.geom_ponto.lng) + jitterLng,
        };
      }
    }
    return { lat: -19.7712, lng: -43.8564 };
  };

  const feedSingleRecordInternal = async (rec: RegistroPolicialDestaque): Promise<{ linkedCount: number }> => {
    const cleanBo = (rec.numero_bo || '').trim();
    const existingOc = occurrences.find(
      (o) => o.numero_bo && cleanBo && o.numero_bo.trim().toLowerCase() === cleanBo.toLowerCase()
    );

    const ocId = existingOc?.id || rec.ocorrencia_app_id || `oc-dest-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const coords = existingOc?.geom_crime || resolveCoordsForRecord(rec);

    const descricaoCompleta = [
      rec.resumo_fato,
      rec.bairro && rec.bairro !== 'Não informado' ? `Bairro: ${rec.bairro}` : '',
      rec.logradouro ? `Logradouro: ${rec.logradouro}` : '',
      rec.regiao_cia ? `Região/Cia: ${rec.regiao_cia}` : '',
      rec.envolvidos_raw ? `Envolvidos: ${rec.envolvidos_raw}` : '',
      rec.drogas_apreendidas ? `Drogas apreendidas: ${rec.drogas_apreendidas}` : '',
      rec.status_prisao ? `Situação: ${rec.status_prisao}` : '',
      rec.equipe_responsavel ? `Equipe: ${rec.equipe_responsavel}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    const ocObj: OcorrenciaCriminal = {
      id: ocId,
      numero_bo: cleanBo || `DEST-${rec.id.slice(-6).toUpperCase()}`,
      data_hora: rec.hora_fato ? `${rec.data_fato} ${rec.hora_fato}` : rec.data_fato || new Date().toISOString(),
      tipificacao_penal: `${CATEGORY_META[rec.categoria]?.shortLabel || 'Destaque'} - ${rec.natureza_original || ''}`.trim(),
      descricao_fato: descricaoCompleta,
      modus_operandi: rec.modus_operandi || rec.resumo_fato.slice(0, 220),
      armas_utilizadas: rec.armas_apreendidas || '',
      veiculo_utilizado: rec.veiculos || '',
      geom_crime: coords,
    };

    // Save to in-memory DB and Firestore
    const existingIdx = db.ocorrencias_criminais.findIndex((o) => o.id === ocObj.id);
    if (existingIdx >= 0) {
      db.ocorrencias_criminais[existingIdx] = ocObj;
    } else {
      db.ocorrencias_criminais.unshift(ocObj);
    }
    await persistOccurrenceToFirebase(ocObj);

    // Link directly matched registered suspects
    const directHits = (recordMatchesMap.get(rec.id) || []).filter((h) => h.matchType === 'DIRETO');
    const linkedIds: string[] = [];
    for (const hit of directHits) {
      await linkOccurrenceToSuspectInFirebase(hit.suspect.id, {
        ...ocObj,
        papel_no_crime: rec.status_prisao || 'Autor / Envolvido (Destaque)',
      });
      linkedIds.push(hit.suspect.id);
    }

    // Update highlight record status in Firestore
    await saveRegistroDestaque({
      ...rec,
      alimentado_no_app: true,
      ocorrencia_app_id: ocObj.id,
      infratores_vinculados_ids: linkedIds,
    });

    return { linkedCount: linkedIds.length };
  };

  const handleFeedRecordsToApp = (targetRecords: RegistroPolicialDestaque[]) => {
    if (targetRecords.length === 0) return;
    onRequireAdmin(
      `Alimentar ${targetRecords.length} registro(s) de destaque no aplicativo`,
      async () => {
        setIsFeedingApp(true);
        try {
          let totalLinked = 0;
          for (const rec of targetRecords) {
            const { linkedCount } = await feedSingleRecordInternal(rec);
            totalLinked += linkedCount;
          }
          setSelectedRecordIds(new Set());
          onRefreshTelemetry();
          showToast(
            'success',
            `${targetRecords.length} registro${targetRecords.length === 1 ? '' : 's'} alimentado${targetRecords.length === 1 ? '' : 's'} no aplicativo (Mapa, Grafo e Triagem)${
              totalLinked > 0 ? ` com ${totalLinked} vínculo(s) automático(s) de infrator` : ''
            }!`
          );
        } catch (err: any) {
          showToast('error', err?.message || 'Erro ao alimentar registros no aplicativo.');
        } finally {
          setIsFeedingApp(false);
        }
      }
    );
  };

  const handleSaveManualRecord = (e: React.FormEvent) => {
    e.preventDefault();
    onRequireAdmin('Adicionar Registro de Destaque', async () => {
      try {
        const envolvidosNomes = parseInvolvedNames(manualForm.envolvidos_raw);
        const natureza = manualForm.natureza_original.trim() || CATEGORY_META[manualForm.categoria].label;
        const categoriaFinal =
          manualForm.categoria || classifyCrimeCategory(natureza, '', manualForm.resumo_fato);

        const newRec: RegistroPolicialDestaque = {
          id: manualForm.numero_bo.trim()
            ? `dest_bo_${manualForm.numero_bo.trim().replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase()}`
            : `dest_manual_${Date.now()}`,
          numero_bo: manualForm.numero_bo.trim() || `DEST-${Date.now().toString().slice(-6)}`,
          data_fato: manualForm.data_fato.trim() || new Date().toLocaleDateString('pt-BR'),
          hora_fato: manualForm.hora_fato.trim(),
          categoria: categoriaFinal,
          natureza_original: natureza,
          bairro: manualForm.bairro.trim() || 'Não informado',
          logradouro: manualForm.logradouro.trim(),
          municipio: manualForm.municipio.trim() || 'Santa Luzia',
          regiao_cia: manualForm.regiao_cia.trim(),
          envolvidos_nomes: envolvidosNomes,
          envolvidos_raw: manualForm.envolvidos_raw.trim(),
          vitimas: manualForm.vitimas.trim(),
          armas_apreendidas: manualForm.armas_apreendidas.trim(),
          drogas_apreendidas: manualForm.drogas_apreendidas.trim(),
          veiculos: manualForm.veiculos.trim(),
          modus_operandi: manualForm.modus_operandi.trim(),
          resumo_fato: manualForm.resumo_fato.trim(),
          status_prisao: manualForm.status_prisao.trim(),
          equipe_responsavel: manualForm.equipe_responsavel.trim(),
          fonte_planilha_nome: 'Cadastro Direto no Banco',
          fonte_aba: 'Manual',
          sincronizado_em: new Date().toISOString(),
          alimentado_no_app: false,
          infratores_vinculados_ids: [],
        };

        await saveRegistroDestaque(newRec);
        setIsManualModalOpen(false);
        setManualForm({
          numero_bo: '',
          data_fato: new Date().toLocaleDateString('pt-BR'),
          hora_fato: '',
          natureza_original: '',
          categoria: 'ROUBO',
          bairro: '',
          logradouro: '',
          municipio: 'Santa Luzia',
          regiao_cia: '',
          envolvidos_raw: '',
          vitimas: '',
          armas_apreendidas: '',
          drogas_apreendidas: '',
          veiculos: '',
          modus_operandi: '',
          resumo_fato: '',
          status_prisao: '',
          equipe_responsavel: '',
        });
        showToast('success', `Registro ${newRec.numero_bo} salvo no Banco de Destaques.`);
      } catch (err: any) {
        showToast('error', err?.message || 'Erro ao salvar registro de destaque.');
      }
    });
  };

  const handleConfirmDeleteRecord = () => {
    if (!recordPendingDelete) return;
    const target = recordPendingDelete;
    onRequireAdmin(`Excluir Registro de Destaque ${target.numero_bo}`, async () => {
      try {
        await removeRegistroDestaque(target.id);
        setRecordPendingDelete(null);
        showToast('info', `Registro ${target.numero_bo} removido do Banco de Destaques.`);
      } catch (err: any) {
        showToast('error', err?.message || 'Erro ao remover registro.');
      }
    });
  };

  const toggleRecordSelection = (id: string) => {
    setSelectedRecordIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    if (selectedRecordIds.size === filteredRecords.length && filteredRecords.length > 0) {
      setSelectedRecordIds(new Set());
    } else {
      setSelectedRecordIds(new Set(filteredRecords.map((r) => r.id)));
    }
  };

  const buildTriageNarrative = (rec: RegistroPolicialDestaque) => {
    return [
      `REGISTRO DE DESTAQUE - B.O./REDS ${rec.numero_bo} (${rec.data_fato}${rec.hora_fato ? ' ' + rec.hora_fato : ''})`,
      `Natureza: ${rec.natureza_original} (${CATEGORY_META[rec.categoria]?.label})`,
      `Local: ${rec.logradouro ? rec.logradouro + ', ' : ''}Bairro ${rec.bairro}, ${rec.municipio}${rec.regiao_cia ? ' (' + rec.regiao_cia + ')' : ''}`,
      rec.envolvidos_raw ? `Envolvidos/Autores: ${rec.envolvidos_raw}` : '',
      rec.armas_apreendidas ? `Armas: ${rec.armas_apreendidas}` : '',
      rec.drogas_apreendidas ? `Drogas: ${rec.drogas_apreendidas}` : '',
      rec.veiculos ? `Veículos: ${rec.veiculos}` : '',
      rec.modus_operandi ? `Modus Operandi: ${rec.modus_operandi}` : '',
      rec.resumo_fato ? `Resumo do Fato: ${rec.resumo_fato}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  };

  // Official Google Sign-In Button component following Google Identity branding guidelines
  const renderGoogleSignInButton = (compact = false) => (
    <button
      type="button"
      onClick={handleGoogleSignIn}
      disabled={isLoggingIn}
      className={`inline-flex items-center justify-center gap-2.5 bg-white hover:bg-[#F8F9FA] active:bg-[#EEEFF1] text-[#1F1F1F] border border-[#747775] rounded font-sans font-medium shadow-sm transition cursor-pointer disabled:opacity-60 ${
        compact ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm'
      }`}
    >
      <svg
        version="1.1"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 48 48"
        className={compact ? 'w-4 h-4 shrink-0' : 'w-5 h-5 shrink-0'}
        style={{ display: 'block' }}
      >
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
        <path fill="none" d="M0 0h48v48H0z" />
      </svg>
      <span>{isLoggingIn ? 'Conectando...' : 'Sign in with Google'}</span>
    </button>
  );

  return (
    <div className="space-y-5">
      {/* Top Banner Header */}
      <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-5 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-lg bg-emerald-950/70 border border-emerald-600/50 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-6 h-6 text-emerald-400" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-extrabold text-[#F3EEE4] tracking-wide uppercase font-mono">
                  Banco de Registros Policiais de Destaque
                </h2>
                <span className="px-2 py-0.5 text-[10px] font-mono font-bold bg-emerald-950/90 text-emerald-300 border border-emerald-700/60 rounded">
                  GOOGLE SHEETS SYNC
                </span>
              </div>
              <p className="text-xs text-[#8E9BAE] mt-1 max-w-2xl">
                Central de pesquisa, alimentação do aplicativo e inteligência estatística abastecida diretamente via Google Sheets — cruzando automaticamente infratores cadastrados e mapeando as regiões com maior incidência criminal.
              </p>
            </div>
          </div>

          {/* Action Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            {needsAuth ? (
              renderGoogleSignInButton(true)
            ) : (
              <div className="flex items-center gap-2 bg-[#0B0D12] border border-emerald-800/50 px-3 py-1.5 rounded text-xs">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span className="text-emerald-300 font-mono truncate max-w-[180px]" title={googleUser?.email || ''}>
                  {googleUser?.email || 'Google Conectado'}
                </span>
                <button
                  type="button"
                  onClick={handleGoogleSignOut}
                  className="text-zinc-400 hover:text-red-400 transition cursor-pointer ml-1"
                  title="Desconectar conta Google"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setIsSheetsPanelOpen((v) => !v)}
              className={`px-3.5 py-1.5 rounded text-xs font-mono font-bold uppercase tracking-wider flex items-center gap-2 border transition cursor-pointer ${
                isSheetsPanelOpen
                  ? 'bg-emerald-600 text-black border-emerald-400'
                  : 'bg-[#171E2D] hover:bg-[#1E293B] text-emerald-300 border-emerald-700/60'
              }`}
            >
              <UploadCloud className="w-3.5 h-3.5" />
              {savedConfig?.spreadsheetId ? 'Configurar Planilha' : 'Conectar Google Sheets'}
            </button>

            {savedConfig?.spreadsheetId && !needsAuth && (
              <button
                type="button"
                onClick={() => handleSyncFromGoogleSheets(undefined, true)}
                disabled={isSyncingSheets}
                className="px-3.5 py-1.5 rounded text-xs font-mono font-bold uppercase tracking-wider bg-[#C4A76E] hover:bg-[#d6ba82] text-black flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingSheets ? 'animate-spin' : ''}`} />
                {isSyncingSheets ? 'Sincronizando...' : 'Sincronizar Agora'}
              </button>
            )}

            <button
              type="button"
              onClick={handleImportAttachedSantaLuziaBase}
              disabled={isSyncingSheets}
              className="px-3 py-1.5 rounded text-xs font-mono font-bold uppercase tracking-wider bg-amber-950/70 hover:bg-amber-900 text-amber-200 border border-amber-600/60 flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              title="Carregar os 35 registros da planilha Santa Luzia 2026 anexada"
            >
              <Database className="w-3.5 h-3.5" />
              Importar Base 2026
            </button>

            <label className="px-3 py-1.5 rounded text-xs font-mono font-bold uppercase tracking-wider bg-[#0B0D12] hover:bg-[#171E2D] text-sky-300 border border-sky-700/50 flex items-center gap-1.5 transition cursor-pointer">
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>CSV</span>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleCsvFileUpload}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={() => setIsManualModalOpen(true)}
              className="px-3 py-1.5 rounded text-xs font-mono font-bold uppercase tracking-wider bg-[#0B0D12] hover:bg-[#171E2D] text-[#DFC897] border border-[#C4A76E]/40 flex items-center gap-1.5 transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Novo Registro
            </button>
          </div>
        </div>

        {/* Linked Spreadsheet & Continuous Sync Strip */}
        {savedConfig?.spreadsheetId && (
          <div className="mt-4 pt-3 border-t border-[#1E2536] flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono text-[#8E9BAE]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-emerald-400 flex items-center gap-1.5">
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Fonte ativa: <strong className="text-[#F3EEE4]">{savedConfig.spreadsheetTitle || savedConfig.spreadsheetId}</strong>
              </span>
              {savedConfig.selectedTabs?.length > 0 && (
                <span>
                  Abas: <strong className="text-zinc-300">{syncAllTabs ? `Todas (${savedConfig.selectedTabs.length})` : savedConfig.selectedTabs.join(', ')}</strong>
                </span>
              )}
              {savedConfig.lastSyncAt && (
                <span>
                  Última sincronização:{' '}
                  <strong className="text-zinc-300">
                    {new Date(savedConfig.lastSyncAt).toLocaleString('pt-BR')}
                  </strong>
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 cursor-pointer text-zinc-300">
                <input
                  type="checkbox"
                  checked={autoSyncEnabled}
                  onChange={(e) => handleToggleAutoSync(e.target.checked)}
                  className="accent-emerald-500 cursor-pointer"
                />
                <span>Sincronização automática</span>
              </label>
              {autoSyncEnabled && (
                <select
                  value={autoSyncIntervalMinutes}
                  onChange={(e) => handleToggleAutoSync(true, Number(e.target.value))}
                  className="bg-[#0B0D12] border border-[#2A344B] rounded px-2 py-0.5 text-[11px] text-emerald-300 font-mono outline-none cursor-pointer"
                  title="Frequência da sincronização automática"
                >
                  <option value={2}>a cada 2 min</option>
                  <option value={5}>a cada 5 min</option>
                  <option value={15}>a cada 15 min</option>
                  <option value={30}>a cada 30 min</option>
                </select>
              )}
              <a
                href={savedConfig.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${savedConfig.spreadsheetId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#C4A76E] hover:underline flex items-center gap-1"
              >
                Abrir Planilha <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        )}
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs font-mono flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/70 border-emerald-700/70 text-emerald-200'
              : feedback.type === 'error'
              ? 'bg-red-950/70 border-red-700/70 text-red-200'
              : 'bg-blue-950/70 border-blue-700/70 text-blue-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Collapsible Google Sheets Connector Drawer */}
      {isSheetsPanelOpen && (
        <div className="bg-[#0B0D12] border border-emerald-700/50 rounded-lg p-5 shadow-2xl space-y-5">
          <div className="flex items-center justify-between border-b border-[#1E2536] pb-3">
            <div className="flex items-center gap-2.5">
              <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
              <div>
                <h3 className="text-sm font-bold text-[#F3EEE4] uppercase font-mono">
                  Conector Google Sheets • Importação de Registros de Destaque
                </h3>
                <p className="text-[11px] text-[#8E9BAE]">
                  Cole o link da sua planilha Google Sheets, selecione uma ou mais abas e sincronize diretamente para o banco de inteligência.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsSheetsPanelOpen(false)}
              className="text-zinc-400 hover:text-white p-1 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {needsAuth ? (
            <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-6 flex flex-col items-center text-center gap-3">
              <FileSpreadsheet className="w-9 h-9 text-emerald-400" />
              <h4 className="text-sm font-bold text-[#F3EEE4]">
                Conecte sua conta Google para ler suas planilhas
              </h4>
              <p className="text-xs text-[#8E9BAE] max-w-md">
                O aplicativo solicita apenas permissão de <strong>leitura</strong> no Google Sheets para puxar as linhas das abas escolhidas — nenhuma alteração é feita na sua planilha original.
              </p>
              <div className="mt-1">{renderGoogleSignInButton(false)}</div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Step 1: Spreadsheet URL / ID */}
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-3 items-end">
                <div className="lg:col-span-3">
                  <label className="block text-[11px] font-mono uppercase font-bold text-[#DFC897] mb-1.5">
                    1. Link ou ID da Planilha Google Sheets
                  </label>
                  <input
                    type="text"
                    value={sheetUrlInput}
                    onChange={(e) => setSheetUrlInput(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/1A2B3C4D.../edit#gid=0"
                    className="w-full bg-[#0E121B] border border-[#2A344B] focus:border-emerald-500 rounded px-3.5 py-2.5 text-xs text-[#F3EEE4] font-mono outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleLoadSpreadsheetMetadata}
                  disabled={isFetchingMeta || !sheetUrlInput.trim()}
                  className="px-4 py-2.5 rounded bg-emerald-600 hover:bg-emerald-500 text-black font-mono font-extrabold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isFetchingMeta ? 'animate-spin' : ''}`} />
                  {isFetchingMeta ? 'Lendo Planilha...' : 'Carregar Abas'}
                </button>
              </div>

              {/* Step 2: Dynamic Tabs Selection */}
              {sheetMeta && (
                <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-mono uppercase font-bold text-[#DFC897] block">
                        2. Planilha: {sheetMeta.title} — Selecione as Abas para Importação
                      </span>
                      <span className="text-[11px] text-[#8E9BAE]">
                        Você pode importar múltiplas abas (ex: Homicídios, Roubos, Tráfico, Operações) de uma só vez.
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] font-mono">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTabs(sheetMeta.sheets.map((s) => s.title));
                          setSyncAllTabs(true);
                        }}
                        className="text-emerald-400 hover:underline cursor-pointer"
                      >
                        Selecionar todas
                      </button>
                      <span className="text-zinc-600">|</span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTabs([]);
                          setSyncAllTabs(false);
                        }}
                        className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
                      >
                        Limpar
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {sheetMeta.sheets.map((tab) => {
                      const active = selectedTabs.includes(tab.title);
                      return (
                        <button
                          key={tab.sheetId}
                          type="button"
                          onClick={() => {
                            setSyncAllTabs(false);
                            setSelectedTabs((prev) =>
                              prev.includes(tab.title)
                                ? prev.filter((t) => t !== tab.title)
                                : [...prev, tab.title]
                            );
                          }}
                          className={`px-3 py-1.5 rounded text-xs font-mono flex items-center gap-2 border transition cursor-pointer ${
                            active
                              ? 'bg-emerald-950/90 text-emerald-200 border-emerald-500 font-bold'
                              : 'bg-[#0B0D12] text-zinc-400 border-[#1E2536] hover:border-zinc-600'
                          }`}
                        >
                          {active ? (
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-zinc-500" />
                          )}
                          <span>{tab.title}</span>
                          <span className="text-[10px] opacity-60">({tab.rowCount} lin.)</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Step 3: Auto-Detected Column Mapping */}
                  {previewHeaders.length > 0 && (
                    <div className="border-t border-[#1E2536] pt-3 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-mono uppercase font-bold text-[#DFC897] flex items-center gap-1.5">
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          3. Mapeamento Inteligente de Colunas ({previewHeaders.length} colunas detectadas)
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowMappingEditor((v) => !v)}
                          className="text-xs font-mono text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          {showMappingEditor ? 'Ocultar editor de colunas' : 'Ajustar colunas manualmente'}
                          {showMappingEditor ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        </button>
                      </div>

                      {/* Detected summary chips */}
                      <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                        {MAPPING_FIELD_LABELS.filter((f) => columnMapping[f.key]).map((f) => (
                          <span
                            key={f.key}
                            className="px-2 py-0.5 rounded bg-[#171E2D] border border-[#2A344B] text-zinc-300"
                          >
                            <span className="text-[#C4A76E]">{f.label}:</span> {columnMapping[f.key]}
                          </span>
                        ))}
                      </div>

                      {showMappingEditor && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 bg-[#0B0D12] p-3.5 rounded border border-[#1E2536]">
                          {MAPPING_FIELD_LABELS.map((field) => (
                            <div key={field.key}>
                              <label className="block text-[10px] font-mono text-zinc-400 mb-1">
                                {field.label} <span className="text-zinc-600">({field.hint})</span>
                              </label>
                              <select
                                value={columnMapping[field.key] || ''}
                                onChange={(e) =>
                                  setColumnMapping((prev) => ({ ...prev, [field.key]: e.target.value }))
                                }
                                className="w-full bg-[#0E121B] border border-[#2A344B] rounded px-2 py-1.5 text-xs text-zinc-200 font-mono outline-none"
                              >
                                <option value="">— Não mapear —</option>
                                {previewHeaders.map((h) => (
                                  <option key={h} value={h}>
                                    {h}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Mini Preview Table */}
                      {previewSampleRows.length > 0 && (
                        <div className="overflow-x-auto border border-[#1E2536] rounded">
                          <table className="w-full text-[11px] font-mono text-left">
                            <thead className="bg-[#141926] text-[#DFC897] border-b border-[#1E2536]">
                              <tr>
                                {previewHeaders.slice(0, 8).map((h, i) => (
                                  <th key={i} className="px-2.5 py-1.5 whitespace-nowrap">
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#1E2536] text-zinc-300">
                              {previewSampleRows.slice(0, 3).map((row, rIdx) => (
                                <tr key={rIdx} className="bg-[#0B0D12]">
                                  {previewHeaders.slice(0, 8).map((_, cIdx) => (
                                    <td key={cIdx} className="px-2.5 py-1.5 max-w-[180px] truncate">
                                      {row[cIdx] || '—'}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Step 4: Continuous Sync & Execute */}
                  <div className="space-y-3 border-t border-[#1E2536] pt-3">
                    <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-zinc-300">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoSyncEnabled}
                          onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                          className="accent-emerald-500"
                        />
                        <span className="text-emerald-300 font-bold">Manter sincronização automática contínua</span>
                      </label>
                      {autoSyncEnabled && (
                        <select
                          value={autoSyncIntervalMinutes}
                          onChange={(e) => setAutoSyncIntervalMinutes(Number(e.target.value))}
                          className="bg-[#0B0D12] border border-[#2A344B] rounded px-2 py-1 text-xs text-zinc-200 font-mono outline-none"
                        >
                          <option value={2}>Verificar a cada 2 min</option>
                          <option value={5}>Verificar a cada 5 min</option>
                          <option value={15}>Verificar a cada 15 min</option>
                          <option value={30}>Verificar a cada 30 min</option>
                        </select>
                      )}
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={syncAllTabs}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setSyncAllTabs(checked);
                            if (checked && sheetMeta) {
                              setSelectedTabs(sheetMeta.sheets.map((s) => s.title));
                            }
                          }}
                          className="accent-emerald-500"
                        />
                        <span>Incluir novas abas automaticamente</span>
                      </label>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-4 text-xs font-mono text-zinc-300">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="syncMode"
                            checked={syncMode === 'merge'}
                            onChange={() => setSyncMode('merge')}
                            className="accent-emerald-500"
                          />
                          <span>Mesclar / Atualizar sem duplicar</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="syncMode"
                            checked={syncMode === 'replace'}
                            onChange={() => setSyncMode('replace')}
                            className="accent-amber-500"
                          />
                          <span>Substituir dados desta planilha</span>
                        </label>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleSyncFromGoogleSheets()}
                        disabled={isSyncingSheets || (!syncAllTabs && selectedTabs.length === 0)}
                        className="px-5 py-2.5 rounded bg-[#C4A76E] hover:bg-[#d6ba82] text-black font-mono font-extrabold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg transition cursor-pointer disabled:opacity-50"
                      >
                        <Database className="w-4 h-4" />
                        {isSyncingSheets
                          ? 'Importando Registros...'
                          : syncAllTabs
                          ? `Vincular e Sincronizar Todas as Abas (${sheetMeta.sheets.length})`
                          : `Puxar Dados de ${selectedTabs.length} Aba${selectedTabs.length === 1 ? '' : 's'}`}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* KPI Metrics Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-3.5">
          <span className="text-[10px] font-mono uppercase text-[#8E9BAE] block">Registros no Banco</span>
          <div className="flex items-baseline justify-between mt-1">
            <span className="text-2xl font-extrabold font-mono text-[#F3EEE4]">{records.length}</span>
            <Database className="w-4 h-4 text-[#C4A76E]" />
          </div>
        </div>

        <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-3.5">
          <span className="text-[10px] font-mono uppercase text-[#8E9BAE] block">Região Mais Crítica</span>
          <div className="flex items-baseline justify-between mt-1 gap-2">
            <span className="text-sm font-extrabold font-mono text-red-400 truncate" title={topRegion?.bairro || '—'}>
              {topRegion ? `${topRegion.bairro} (${topRegion.total})` : '—'}
            </span>
            <Flame className="w-4 h-4 text-red-400 shrink-0" />
          </div>
        </div>

        <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-3.5">
          <span className="text-[10px] font-mono uppercase text-[#8E9BAE] block">Natureza Predominante</span>
          <div className="flex items-baseline justify-between mt-1 gap-2">
            <span className="text-sm font-extrabold font-mono text-amber-300 truncate">
              {topCategory ? `${CATEGORY_META[topCategory.category].shortLabel} (${topCategory.count})` : '—'}
            </span>
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
          </div>
        </div>

        <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-3.5">
          <span className="text-[10px] font-mono uppercase text-[#8E9BAE] block">Infratores Cruzados</span>
          <div className="flex items-baseline justify-between mt-1">
            <span className="text-2xl font-extrabold font-mono text-sky-400">
              {suspectCrossAnalytics.registeredRanking.length}
            </span>
            <Users className="w-4 h-4 text-sky-400" />
          </div>
        </div>

        <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-3.5">
          <span className="text-[10px] font-mono uppercase text-[#8E9BAE] block">Alimentados no App</span>
          <div className="flex items-baseline justify-between mt-1">
            <span className="text-2xl font-extrabold font-mono text-emerald-400">
              {fedToAppCount}
              <span className="text-xs text-[#8E9BAE] font-normal">/{records.length}</span>
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2536] pb-3">
        <div className="flex flex-wrap gap-2 font-mono">
          <button
            type="button"
            onClick={() => setSubView('pesquisa')}
            className={`px-4 py-2 rounded text-xs uppercase tracking-wider flex items-center gap-2 transition cursor-pointer ${
              subView === 'pesquisa'
                ? 'bg-[#C4A76E] text-black font-extrabold'
                : 'bg-[#0E121B] text-[#8E9BAE] hover:text-white border border-[#1E2536]'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            Pesquisa & Alimentação ({records.length})
          </button>

          <button
            type="button"
            onClick={() => setSubView('infratores')}
            className={`px-4 py-2 rounded text-xs uppercase tracking-wider flex items-center gap-2 transition cursor-pointer ${
              subView === 'infratores'
                ? 'bg-[#C4A76E] text-black font-extrabold'
                : 'bg-[#0E121B] text-[#8E9BAE] hover:text-white border border-[#1E2536]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Cruzamento de Infratores ({suspectCrossAnalytics.registeredRanking.length} cadastrados /{' '}
            {suspectCrossAnalytics.unregisteredRanking.length} novos)
          </button>

          <button
            type="button"
            onClick={() => setSubView('regioes')}
            className={`px-4 py-2 rounded text-xs uppercase tracking-wider flex items-center gap-2 transition cursor-pointer ${
              subView === 'regioes'
                ? 'bg-[#C4A76E] text-black font-extrabold'
                : 'bg-[#0E121B] text-[#8E9BAE] hover:text-white border border-[#1E2536]'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            Regiões com Mais Crimes ({regionHotspots.length})
          </button>
        </div>

        {!isAdmin && (
          <span className="text-[11px] font-mono text-amber-400/90 flex items-center gap-1.5">
            <Lock className="w-3 h-3" /> Modo Consulta (sincronizar/alimentar solicita PIN Admin)
          </span>
        )}
      </div>

      {/* ===================================================================== */}
      {/* SUB-VIEW 1: PESQUISA & ALIMENTAÇÃO */}
      {/* ===================================================================== */}
      {subView === 'pesquisa' && (
        <div className="space-y-4">
          {/* Search Bar & Filters */}
          <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-4 space-y-3.5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-5 relative">
                <Search className="w-4 h-4 text-[#C4A76E] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Pesquisa estilo Google: REDS, nome, vulgo, bairro, rua, arma, droga, placa, histórico..."
                  className="w-full bg-[#0B0D12] border border-[#2A344B] focus:border-[#C4A76E] rounded pl-10 pr-8 py-2.5 text-xs text-[#F3EEE4] font-mono outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="lg:col-span-2">
                <select
                  value={selectedBairroFilter}
                  onChange={(e) => setSelectedBairroFilter(e.target.value)}
                  className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-3 py-2.5 text-xs text-[#F3EEE4] font-mono outline-none"
                >
                  <option value="ALL">Todos Bairros ({uniqueBairros.length})</option>
                  {uniqueBairros.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name} ({b.count})
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-2">
                <select
                  value={selectedCiaFilter}
                  onChange={(e) => setSelectedCiaFilter(e.target.value)}
                  className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-3 py-2.5 text-xs text-[#F3EEE4] font-mono outline-none"
                >
                  <option value="ALL">Todas Cias PM ({uniqueCias.length})</option>
                  {uniqueCias.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name} ({c.count})
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOnlyMatchedSuspects((v) => !v)}
                  className={`flex-1 px-2.5 py-2.5 rounded text-[11px] font-mono border transition cursor-pointer ${
                    onlyMatchedSuspects
                      ? 'bg-sky-950/80 border-sky-500 text-sky-200 font-bold'
                      : 'bg-[#0B0D12] border-[#2A344B] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Com Infrator Cruzado
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyPendingFeed((v) => !v)}
                  className={`flex-1 px-2.5 py-2.5 rounded text-[11px] font-mono border transition cursor-pointer ${
                    onlyPendingFeed
                      ? 'bg-amber-950/80 border-amber-500 text-amber-200 font-bold'
                      : 'bg-[#0B0D12] border-[#2A344B] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Não Alimentados
                </button>
              </div>
            </div>

            {/* Category Filter Bar */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedCategory('ALL')}
                className={`px-3 py-1 rounded text-[11px] font-mono border transition cursor-pointer ${
                  selectedCategory === 'ALL'
                    ? 'bg-[#C4A76E] text-black border-[#C4A76E] font-bold'
                    : 'bg-[#0B0D12] text-zinc-400 border-[#1E2536] hover:text-white'
                }`}
              >
                Todos ({records.length})
              </button>
              {ALL_CATEGORIES.map((cat) => {
                const meta = CATEGORY_META[cat];
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3 py-1 rounded text-[11px] font-mono border flex items-center gap-1.5 transition cursor-pointer ${
                      active
                        ? `${meta.badgeClass} font-bold ring-1 ring-white/30`
                        : 'bg-[#0B0D12] text-zinc-400 border-[#1E2536] hover:text-white'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${meta.dotColor}`} />
                    <span>{meta.shortLabel}</span>
                    <span className="opacity-70">({categoryCounts[cat]})</span>
                  </button>
                );
              })}
            </div>

            {/* Per-Sheet / Tab Filter Bar (shows every tab imported from Google Sheets) */}
            {uniqueTabs.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#1E2536]/80">
                <span className="text-[10px] font-mono uppercase text-[#8E9BAE] mr-1 flex items-center gap-1">
                  <FileSpreadsheet className="w-3 h-3 text-emerald-400" />
                  Folhas Sheets ({uniqueTabs.length}):
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedTabFilter('ALL')}
                  className={`px-2.5 py-0.5 rounded text-[10px] font-mono border transition cursor-pointer ${
                    selectedTabFilter === 'ALL'
                      ? 'bg-emerald-950/90 text-emerald-200 border-emerald-500 font-bold'
                      : 'bg-[#0B0D12] text-zinc-400 border-[#1E2536] hover:text-white'
                  }`}
                >
                  Todas ({records.length})
                </button>
                {uniqueTabs.map((tab) => {
                  const active = selectedTabFilter === tab.name;
                  return (
                    <button
                      key={tab.name}
                      type="button"
                      onClick={() => setSelectedTabFilter(active ? 'ALL' : tab.name)}
                      className={`px-2.5 py-0.5 rounded text-[10px] font-mono border transition cursor-pointer ${
                        active
                          ? 'bg-emerald-950/90 text-emerald-200 border-emerald-400 font-bold'
                          : 'bg-[#0B0D12] text-zinc-400 border-[#1E2536] hover:text-zinc-200'
                      }`}
                    >
                      {tab.name} <span className="opacity-70">({tab.count})</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Bulk Selection & Feed Toolbar */}
            {filteredRecords.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1E2536] text-xs font-mono">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={toggleSelectAllFiltered}
                    className="flex items-center gap-1.5 text-zinc-300 hover:text-white cursor-pointer"
                  >
                    {selectedRecordIds.size === filteredRecords.length && filteredRecords.length > 0 ? (
                      <CheckSquare className="w-4 h-4 text-[#C4A76E]" />
                    ) : (
                      <Square className="w-4 h-4 text-zinc-500" />
                    )}
                    <span>
                      {selectedRecordIds.size > 0
                        ? `${selectedRecordIds.size} selecionado(s)`
                        : `Selecionar todos (${filteredRecords.length})`}
                    </span>
                  </button>
                  <span className="text-zinc-500">
                    Exibindo <strong className="text-zinc-200">{filteredRecords.length}</strong> de {records.length}
                  </span>
                </div>

                {selectedRecordIds.size > 0 && (
                  <button
                    type="button"
                    disabled={isFeedingApp}
                    onClick={() =>
                      handleFeedRecordsToApp(filteredRecords.filter((r) => selectedRecordIds.has(r.id)))
                    }
                    className="px-3.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-black font-extrabold text-[11px] uppercase flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    {isFeedingApp
                      ? 'Alimentando App...'
                      : `Alimentar ${selectedRecordIds.size} Selecionado(s) no App`}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Empty State */}
          {!isLoadingRecords && records.length === 0 && (
            <div className="bg-[#0E121B] border border-dashed border-[#2A344B] rounded-lg p-10 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-full bg-emerald-950/60 border border-emerald-700/50 flex items-center justify-center">
                <FileSpreadsheet className="w-7 h-7 text-emerald-400" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-[#F3EEE4] font-mono uppercase">
                  Nenhum Registro de Destaque Importado Ainda
                </h3>
                <p className="text-xs text-[#8E9BAE] max-w-lg mx-auto">
                  Conecte sua planilha do <strong>Google Sheets</strong> contendo os registros policiais de destaque (homicídios, roubos, furtos, tráfico de drogas, porte de arma de fogo, operações, etc.) para alimentar automaticamente a pesquisa, o cruzamento de infratores e o mapa de incidência por região.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleImportAttachedSantaLuziaBase}
                  disabled={isSyncingSheets}
                  className="px-5 py-2.5 rounded bg-[#C4A76E] hover:bg-[#d6ba82] text-black font-mono font-extrabold text-xs uppercase tracking-wider flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Database className="w-4 h-4" />
                  Importar Planilha Anexada (Santa Luzia 2026 — 35 REDS)
                </button>
                {needsAuth ? (
                  renderGoogleSignInButton(false)
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsSheetsPanelOpen(true)}
                    className="px-5 py-2.5 rounded bg-emerald-600 hover:bg-emerald-500 text-black font-mono font-extrabold text-xs uppercase tracking-wider flex items-center gap-2 cursor-pointer"
                  >
                    <UploadCloud className="w-4 h-4" />
                    Vincular Planilha Google Sheets
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsManualModalOpen(true)}
                  className="px-4 py-2.5 rounded bg-[#171E2D] hover:bg-[#1E293B] text-[#DFC897] border border-[#C4A76E]/40 font-mono font-bold text-xs uppercase flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Cadastrar Registro Manualmente
                </button>
              </div>
            </div>
          )}

          {/* Records List */}
          {filteredRecords.length > 0 && (
            <div className="space-y-2.5">
              {filteredRecords.map((rec) => {
                const catMeta = CATEGORY_META[rec.categoria] || CATEGORY_META.OUTROS;
                const hits = recordMatchesMap.get(rec.id) || [];
                const directHits = hits.filter((h) => h.matchType === 'DIRETO');
                const territorialHits = hits.filter((h) => h.matchType === 'TERRITORIAL');
                const isExpanded = expandedRecordId === rec.id;
                const isSelected = selectedRecordIds.has(rec.id);

                return (
                  <div
                    key={rec.id}
                    className={`bg-[#0E121B] border rounded-lg transition ${
                      isSelected
                        ? 'border-[#C4A76E] ring-1 ring-[#C4A76E]/40'
                        : directHits.length > 0
                        ? 'border-sky-800/70 hover:border-sky-600/80'
                        : 'border-[#1E2536] hover:border-[#2E3A52]'
                    }`}
                  >
                    {/* Main Row */}
                    <div className="p-4 flex flex-col lg:flex-row lg:items-start gap-3">
                      <div className="flex items-start gap-3 flex-1 min-w-0">
                        <button
                          type="button"
                          onClick={() => toggleRecordSelection(rec.id)}
                          className="mt-0.5 text-zinc-400 hover:text-[#C4A76E] cursor-pointer shrink-0"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-[#C4A76E]" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>

                        <div className="flex-1 min-w-0 space-y-2">
                          {/* Top Badges Line */}
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-2 py-0.5 text-[10px] font-mono font-bold uppercase rounded border ${catMeta.badgeClass}`}
                            >
                              {catMeta.shortLabel}
                            </span>
                            <span className="text-xs font-mono font-extrabold text-[#F3EEE4]">
                              REDS / B.O. {rec.numero_bo}
                            </span>
                            <span className="text-[11px] font-mono text-[#8E9BAE] flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              {rec.data_fato}
                              {rec.hora_fato ? ` • ${rec.hora_fato}` : ''}
                            </span>
                            {rec.status_prisao && (
                              <span className="px-2 py-0.5 text-[10px] font-mono bg-zinc-900 border border-zinc-700 text-zinc-200 rounded">
                                {rec.status_prisao}
                              </span>
                            )}
                            {rec.alimentado_no_app && (
                              <span className="px-2 py-0.5 text-[10px] font-mono bg-emerald-950/80 border border-emerald-700/70 text-emerald-300 rounded flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" /> Alimentado no App
                              </span>
                            )}
                            {rec.fonte_aba && (
                              <span className="text-[10px] font-mono text-zinc-500">
                                Aba: {rec.fonte_aba}
                              </span>
                            )}
                          </div>

                          {/* Nature & Location */}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                            <span className="text-[#DFC897] font-semibold">
                              {rec.natureza_original}
                            </span>
                            <span className="text-zinc-300 flex items-center gap-1">
                              <MapPin className="w-3.5 h-3.5 text-red-400 shrink-0" />
                              <strong>{normalizeBairroKey(rec.bairro)}</strong>
                              {rec.logradouro ? ` — ${rec.logradouro}` : ''}
                              {rec.municipio ? ` (${rec.municipio})` : ''}
                            </span>
                            {rec.regiao_cia && (
                              <span className="text-[11px] font-mono text-zinc-400">
                                Setor/Cia: {rec.regiao_cia}
                              </span>
                            )}
                          </div>

                          {/* Summary excerpt */}
                          {rec.resumo_fato && (
                            <p className={`text-xs text-zinc-300 leading-relaxed ${isExpanded ? '' : 'line-clamp-2'}`}>
                              {rec.resumo_fato}
                            </p>
                          )}

                          {/* Cross-Referenced Suspects Strip */}
                          {(directHits.length > 0 || rec.envolvidos_nomes.length > 0) && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              {directHits.map((hit) => (
                                <button
                                  key={hit.suspect.id}
                                  type="button"
                                  onClick={() => onSelectSuspect(hit.suspect.id)}
                                  className="px-2 py-0.5 rounded bg-sky-950/90 hover:bg-sky-900 border border-sky-600/70 text-sky-200 text-[10px] font-mono flex items-center gap-1.5 transition cursor-pointer"
                                  title={`${hit.reason} — Clique para abrir ficha completa`}
                                >
                                  <Sparkles className="w-3 h-3 text-sky-400" />
                                  <span className="font-bold">
                                    {hit.suspect.vulgo
                                      ? `${hit.suspect.nome_completo} ("${hit.suspect.vulgo}")`
                                      : hit.suspect.nome_completo}
                                  </span>
                                  {hit.suspect.status_mandado_prisao && (
                                    <span className="px-1 bg-red-600 text-white rounded text-[9px] font-black">
                                      MANDADO
                                    </span>
                                  )}
                                </button>
                              ))}

                              {rec.envolvidos_nomes
                                .filter((name) => {
                                  const nn = normalizeText(name);
                                  return !directHits.some((h) => {
                                    const fn = normalizeText(h.suspect.nome_completo || '');
                                    const vn = normalizeText(h.suspect.vulgo || '');
                                    return (
                                      (fn && (fn.includes(nn) || nn.includes(fn))) ||
                                      (vn.length >= 3 && nn.includes(vn))
                                    );
                                  });
                                })
                                .map((name, idx) => (
                                  <span
                                    key={idx}
                                    className="px-2 py-0.5 rounded bg-[#141926] border border-[#2A344B] text-zinc-300 text-[10px] font-mono flex items-center gap-1.5"
                                  >
                                    <span>{name}</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onQuickCreateSuspect({
                                          nome_completo: name,
                                          bairro: rec.bairro,
                                          municipio: rec.municipio,
                                          numero_bo: rec.numero_bo,
                                          tipificacao: rec.natureza_original,
                                        })
                                      }
                                      className="text-[#C4A76E] hover:text-amber-300 cursor-pointer"
                                      title="Cadastrar este envolvido no Banco de Investigados"
                                    >
                                      <UserPlus className="w-3 h-3" />
                                    </button>
                                  </span>
                                ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Right Action Buttons */}
                      <div className="flex flex-wrap lg:flex-col items-stretch gap-1.5 shrink-0 lg:w-44">
                        <button
                          type="button"
                          disabled={isFeedingApp}
                          onClick={() => handleFeedRecordsToApp([rec])}
                          className={`px-2.5 py-1.5 rounded text-[11px] font-mono font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                            rec.alimentado_no_app
                              ? 'bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-300 border border-emerald-700/60'
                              : 'bg-emerald-600 hover:bg-emerald-500 text-black'
                          }`}
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          {rec.alimentado_no_app ? 'Re-alimentar App' : 'Alimentar no App'}
                        </button>

                        <button
                          type="button"
                          onClick={() => onSendToTriageAI(buildTriageNarrative(rec))}
                          className="px-2.5 py-1.5 rounded bg-blue-950/70 hover:bg-blue-900 text-blue-200 border border-blue-700/60 text-[11px] font-mono font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                        >
                          <BrainCircuit className="w-3.5 h-3.5" />
                          Cruzar na Triagem IA
                        </button>

                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setExpandedRecordId(isExpanded ? null : rec.id)}
                            className="flex-1 px-2 py-1 rounded bg-[#141926] hover:bg-[#1E2536] text-zinc-300 border border-[#2A344B] text-[10px] font-mono flex items-center justify-center gap-1 cursor-pointer"
                          >
                            {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                            {isExpanded ? 'Menos' : 'Detalhes'}
                          </button>

                          <button
                            type="button"
                            onClick={() => setRecordPendingDelete(rec)}
                            className="px-2 py-1 rounded bg-red-950/40 hover:bg-red-900/60 text-red-300 border border-red-900/60 text-[10px] font-mono cursor-pointer"
                            title="Excluir registro do Banco de Destaques"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Expanded Details Drawer */}
                    {isExpanded && (
                      <div className="border-t border-[#1E2536] bg-[#0B0D12] px-4 py-3.5 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono">
                        <div className="space-y-1.5">
                          <span className="text-[10px] uppercase font-bold text-[#C4A76E] block">
                            Apreensões & Meios Empregados
                          </span>
                          <p className="text-zinc-300">
                            <span className="text-zinc-500">Armas:</span> {rec.armas_apreendidas || 'Não informado'}
                          </p>
                          <p className="text-zinc-300">
                            <span className="text-zinc-500">Drogas:</span> {rec.drogas_apreendidas || 'Não informado'}
                          </p>
                          <p className="text-zinc-300">
                            <span className="text-zinc-500">Veículos:</span> {rec.veiculos || 'Não informado'}
                          </p>
                          <p className="text-zinc-300">
                            <span className="text-zinc-500">Modus Operandi:</span> {rec.modus_operandi || 'Não informado'}
                          </p>
                        </div>

                        <div className="space-y-1.5">
                          <span className="text-[10px] uppercase font-bold text-[#C4A76E] block">
                            Dados Operacionais
                          </span>
                          <p className="text-zinc-300">
                            <span className="text-zinc-500">Vítimas:</span> {rec.vitimas || 'Não informado'}
                          </p>
                          <p className="text-zinc-300">
                            <span className="text-zinc-500">Unidade/Equipe:</span> {rec.equipe_responsavel || 'Não informado'}
                          </p>
                          {rec.relator_nome && (
                            <p className="text-zinc-300">
                              <span className="text-zinc-500">Relator REDS:</span> {rec.relator_nome}
                            </p>
                          )}
                          {rec.natureza_secundaria && (
                            <p className="text-zinc-300">
                              <span className="text-zinc-500">Nat. Secundária:</span> {rec.natureza_secundaria}
                            </p>
                          )}
                          <p className="text-zinc-300">
                            <span className="text-zinc-500">Origem:</span> {rec.fonte_planilha_nome || 'Planilha'}{' '}
                            {rec.fonte_aba ? `(${rec.fonte_aba})` : ''}
                          </p>
                          {rec.latitude && rec.longitude && onFocusMapCoords && (
                            <button
                              type="button"
                              onClick={() =>
                                onFocusMapCoords({ lat: Number(rec.latitude), lng: Number(rec.longitude) })
                              }
                              className="text-sky-400 hover:underline flex items-center gap-1 cursor-pointer mt-1"
                            >
                              <Crosshair className="w-3.5 h-3.5" />
                              Ver coordenada ({rec.latitude}, {rec.longitude}) no Mapa
                            </button>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <span className="text-[10px] uppercase font-bold text-[#C4A76E] block">
                            Infratores com Atuação neste Bairro ({territorialHits.length})
                          </span>
                          {territorialHits.length === 0 ? (
                            <p className="text-zinc-500 text-[11px]">
                              Nenhum investigado cadastrado com endereço neste bairro.
                            </p>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {territorialHits.slice(0, 8).map((th) => (
                                <button
                                  key={th.suspect.id}
                                  type="button"
                                  onClick={() => onSelectSuspect(th.suspect.id)}
                                  className="px-2 py-0.5 rounded bg-[#141926] hover:bg-[#1E293B] border border-[#2A344B] text-zinc-200 text-[10px] cursor-pointer"
                                >
                                  {th.suspect.vulgo || th.suspect.nome_completo}
                                  {th.suspect.gangue_faccao ? ` • ${th.suspect.gangue_faccao}` : ''}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {records.length > 0 && filteredRecords.length === 0 && (
            <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-8 text-center text-xs font-mono text-[#8E9BAE]">
              Nenhum registro encontrado com os filtros atuais.{' '}
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedCategory('ALL');
                  setSelectedBairroFilter('ALL');
                  setSelectedCiaFilter('ALL');
                  setOnlyMatchedSuspects(false);
                  setOnlyPendingFeed(false);
                }}
                className="text-[#C4A76E] underline ml-1 cursor-pointer"
              >
                Limpar filtros
              </button>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-VIEW 2: CRUZAMENTO DE INFRATORES */}
      {/* ===================================================================== */}
      {subView === 'infratores' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {/* Registered Suspects Found in Highlights */}
          <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#1E2536] pb-3">
              <div>
                <h3 className="text-sm font-extrabold font-mono uppercase text-[#F3EEE4] flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-sky-400" />
                  Investigados Cadastrados Cruzados ({suspectCrossAnalytics.registeredRanking.length})
                </h3>
                <p className="text-[11px] text-[#8E9BAE]">
                  Infratores do Banco de Investigados identificados diretamente nos registros do Google Sheets.
                </p>
              </div>
            </div>

            {suspectCrossAnalytics.registeredRanking.length === 0 ? (
              <p className="text-xs font-mono text-[#8E9BAE] py-6 text-center">
                Nenhum investigado cadastrado foi cruzado diretamente nos registros atuais.
              </p>
            ) : (
              <div className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
                {suspectCrossAnalytics.registeredRanking.map((item) => (
                  <div
                    key={item.suspect.id}
                    className="bg-[#0B0D12] border border-[#1E2536] hover:border-sky-700/70 rounded-lg p-3.5 flex items-start justify-between gap-3 transition"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      {item.suspect.foto_url ? (
                        <img
                          src={item.suspect.foto_url}
                          alt={item.suspect.nome_completo}
                          className="w-12 h-12 rounded object-cover border border-[#2A344B] shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded bg-[#141926] border border-[#2A344B] flex items-center justify-center text-xs font-mono text-zinc-500 shrink-0">
                          S/F
                        </div>
                      )}
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-[#F3EEE4] font-mono">
                            {item.suspect.nome_completo}
                          </span>
                          {item.suspect.vulgo && (
                            <span className="text-[11px] text-[#C4A76E] font-mono">
                              "{item.suspect.vulgo}"
                            </span>
                          )}
                          {item.suspect.status_mandado_prisao && (
                            <span className="px-1.5 py-0.5 text-[9px] font-mono font-black bg-red-600 text-white rounded">
                              MANDADO ATIVO
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#8E9BAE] font-mono">
                          Facção: <strong className="text-zinc-300">{item.suspect.gangue_faccao || 'Não informada'}</strong>
                        </div>
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {Array.from(item.categories).map((cat) => (
                            <span
                              key={cat}
                              className={`px-1.5 py-0.5 text-[9px] font-mono font-bold rounded border ${CATEGORY_META[cat].badgeClass}`}
                            >
                              {CATEGORY_META[cat].shortLabel}
                            </span>
                          ))}
                          {Array.from(item.bairros).map((b) => (
                            <span
                              key={b}
                              className="px-1.5 py-0.5 text-[9px] font-mono bg-[#141926] text-zinc-300 border border-[#2A344B] rounded"
                            >
                              {b}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <span className="px-2.5 py-1 rounded bg-sky-950/90 border border-sky-700/60 text-sky-300 text-xs font-mono font-extrabold">
                        {item.directRecords.length} B.O.{item.directRecords.length === 1 ? '' : 's'}
                      </span>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => onSelectSuspect(item.suspect.id)}
                          className="px-2 py-1 rounded bg-[#171E2D] hover:bg-[#243049] text-zinc-200 text-[10px] font-mono font-bold cursor-pointer"
                        >
                          Ficha
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery(item.suspect.vulgo || item.suspect.nome_completo);
                            setSubView('pesquisa');
                          }}
                          className="px-2 py-1 rounded bg-[#C4A76E]/20 hover:bg-[#C4A76E]/30 text-[#DFC897] border border-[#C4A76E]/40 text-[10px] font-mono font-bold cursor-pointer"
                        >
                          Filtrar
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Unregistered Recurring Suspects Detected in Sheets */}
          <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#1E2536] pb-3">
              <div>
                <h3 className="text-sm font-extrabold font-mono uppercase text-[#F3EEE4] flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-amber-400" />
                  Envolvidos Ainda Não Cadastrados ({suspectCrossAnalytics.unregisteredRanking.length})
                </h3>
                <p className="text-[11px] text-[#8E9BAE]">
                  Nomes citados nas planilhas sem ficha no Banco de Investigados — ordenados por reincidência para alimentação rápida.
                </p>
              </div>
            </div>

            {suspectCrossAnalytics.unregisteredRanking.length === 0 ? (
              <p className="text-xs font-mono text-[#8E9BAE] py-6 text-center">
                Todos os envolvidos detectados já estão cadastrados ou nenhum nome foi informado nos registros.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-[640px] overflow-y-auto pr-1">
                {suspectCrossAnalytics.unregisteredRanking.slice(0, 60).map((item, idx) => {
                  const latestRec = item.records[0];
                  return (
                    <div
                      key={idx}
                      className="bg-[#0B0D12] border border-[#1E2536] hover:border-amber-600/50 rounded-lg p-3 flex items-center justify-between gap-3 transition"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold font-mono text-[#F3EEE4] truncate">
                            {item.displayName}
                          </span>
                          {item.records.length >= 2 && (
                            <span className="px-1.5 py-0.5 text-[9px] font-mono font-black bg-amber-500/20 text-amber-300 border border-amber-500/50 rounded">
                              REINCIDENTE ({item.records.length}x)
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {Array.from(item.categories).map((cat) => (
                            <span
                              key={cat}
                              className={`px-1.5 py-0.5 text-[9px] font-mono rounded border ${CATEGORY_META[cat].badgeClass}`}
                            >
                              {CATEGORY_META[cat].shortLabel}
                            </span>
                          ))}
                          {Array.from(item.bairros).slice(0, 3).map((b) => (
                            <span
                              key={b}
                              className="px-1.5 py-0.5 text-[9px] font-mono bg-[#141926] text-zinc-400 rounded"
                            >
                              {b}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery(item.displayName);
                            setSubView('pesquisa');
                          }}
                          className="px-2 py-1.5 rounded bg-[#141926] hover:bg-[#1E2536] text-zinc-300 text-[10px] font-mono cursor-pointer"
                        >
                          Ver B.O.s ({item.records.length})
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onQuickCreateSuspect({
                              nome_completo: item.displayName,
                              bairro: latestRec?.bairro,
                              municipio: latestRec?.municipio,
                              numero_bo: latestRec?.numero_bo,
                              tipificacao: latestRec?.natureza_original,
                            })
                          }
                          className="px-2.5 py-1.5 rounded bg-[#C4A76E] hover:bg-[#d6ba82] text-black font-mono font-extrabold text-[10px] uppercase flex items-center gap-1 cursor-pointer"
                        >
                          <UserPlus className="w-3 h-3" />
                          Cadastrar
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-VIEW 3: REGIÕES COM MAIS CRIMES & INCIDÊNCIA CRIMINAL */}
      {/* ===================================================================== */}
      {subView === 'regioes' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
            {/* Regional Ranking with Stacked Bars */}
            <div className="xl:col-span-2 bg-[#0E121B] border border-[#1E2536] rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2536] pb-3">
                <div>
                  <h3 className="text-sm font-extrabold font-mono uppercase text-[#F3EEE4] flex items-center gap-2">
                    <Flame className="w-4 h-4 text-red-400" />
                    Ranking das Regiões / Bairros com Maior Incidência Criminal
                  </h3>
                  <p className="text-[11px] text-[#8E9BAE]">
                    Clique em qualquer bairro para filtrar imediatamente todos os registros daquela região.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 text-[10px] font-mono">
                  {ALL_CATEGORIES.filter((c) => c !== 'OUTROS').map((cat) => (
                    <span key={cat} className="flex items-center gap-1 text-zinc-400">
                      <span className={`w-2 h-2 rounded-full ${CATEGORY_META[cat].dotColor}`} />
                      {CATEGORY_META[cat].shortLabel}
                    </span>
                  ))}
                </div>
              </div>

              {regionHotspots.length === 0 ? (
                <p className="text-xs font-mono text-[#8E9BAE] py-8 text-center">
                  Importe registros do Google Sheets para visualizar o ranking de incidência por região.
                </p>
              ) : (
                <div className="space-y-3">
                  {regionHotspots.slice(0, 15).map((reg, index) => {
                    const maxTotal = regionHotspots[0]?.total || 1;
                    const barWidthPct = Math.max(8, Math.round((reg.total / maxTotal) * 100));
                    const sharePct = records.length > 0 ? Math.round((reg.total / records.length) * 100) : 0;

                    return (
                      <div
                        key={reg.bairro}
                        onClick={() => {
                          setSelectedBairroFilter(reg.bairro);
                          setSubView('pesquisa');
                        }}
                        className="bg-[#0B0D12] border border-[#1E2536] hover:border-[#C4A76E]/70 rounded-lg p-3.5 space-y-2 cursor-pointer transition"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`w-6 h-6 rounded flex items-center justify-center text-xs font-mono font-black ${
                                index === 0
                                  ? 'bg-red-600 text-white'
                                  : index === 1
                                  ? 'bg-orange-600 text-white'
                                  : index === 2
                                  ? 'bg-amber-600 text-black'
                                  : 'bg-[#171E2D] text-zinc-300'
                              }`}
                            >
                              {index + 1}
                            </span>
                            <div>
                              <span className="text-xs font-extrabold font-mono text-[#F3EEE4]">
                                {reg.bairro}
                              </span>
                              {reg.regioesCia.size > 0 && (
                                <span className="ml-2 text-[10px] font-mono text-zinc-500">
                                  ({Array.from(reg.regioesCia).join(', ')})
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-3 text-xs font-mono">
                            {reg.armasCount > 0 && (
                              <span className="text-[10px] text-rose-300 bg-rose-950/60 border border-rose-800/60 px-1.5 py-0.5 rounded">
                                {reg.armasCount} c/ arma
                              </span>
                            )}
                            {reg.drogasCount > 0 && (
                              <span className="text-[10px] text-purple-300 bg-purple-950/60 border border-purple-800/60 px-1.5 py-0.5 rounded">
                                {reg.drogasCount} c/ droga
                              </span>
                            )}
                            <span className="text-[#F3EEE4] font-extrabold">
                              {reg.total} <span className="text-zinc-500 font-normal">({sharePct}%)</span>
                            </span>
                          </div>
                        </div>

                        {/* Stacked Category Bar */}
                        <div className="w-full h-3 bg-[#141926] rounded overflow-hidden">
                          <div className="h-full flex" style={{ width: `${barWidthPct}%` }}>
                            {ALL_CATEGORIES.map((cat) => {
                              const count = reg.byCategory[cat] || 0;
                              if (count === 0) return null;
                              const segPct = (count / reg.total) * 100;
                              return (
                                <div
                                  key={cat}
                                  style={{
                                    width: `${segPct}%`,
                                    backgroundColor: CATEGORY_META[cat].barColor,
                                  }}
                                  title={`${CATEGORY_META[cat].label}: ${count}`}
                                />
                              );
                            })}
                          </div>
                        </div>

                        {/* Factions & Suspects Cross-Info */}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#8E9BAE]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {reg.factions.size > 0 ? (
                              Array.from(reg.factions).map((fac) => (
                                <span
                                  key={fac}
                                  className="px-1.5 py-0.5 rounded bg-red-950/60 border border-red-800/60 text-red-300"
                                >
                                  Facção: {fac}
                                </span>
                              ))
                            ) : (
                              <span>Sem facção mapeada neste bairro</span>
                            )}
                          </div>
                          <span>
                            {reg.directSuspectIds.size} infrator(es) citado(s) • {reg.localSuspectsCount} cadastrado(s) na área
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Category Distribution Card */}
            <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-5 space-y-4">
              <div className="border-b border-[#1E2536] pb-3">
                <h3 className="text-sm font-extrabold font-mono uppercase text-[#F3EEE4] flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#C4A76E]" />
                  Distribuição por Natureza
                </h3>
                <p className="text-[11px] text-[#8E9BAE]">
                  Proporção dos registros de destaque por tipificação.
                </p>
              </div>

              <div className="space-y-3">
                {ALL_CATEGORIES.map((cat) => {
                  const count = categoryCounts[cat];
                  const pct = records.length > 0 ? Math.round((count / records.length) * 100) : 0;
                  const meta = CATEGORY_META[cat];
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setSelectedCategory(cat);
                        setSubView('pesquisa');
                      }}
                      className="w-full text-left space-y-1.5 group cursor-pointer"
                    >
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="text-zinc-200 group-hover:text-[#C4A76E] transition flex items-center gap-2">
                          <span className={`w-2.5 h-2.5 rounded-full ${meta.dotColor}`} />
                          {meta.label}
                        </span>
                        <span className="font-bold text-[#F3EEE4]">
                          {count} <span className="text-zinc-500 font-normal">({pct}%)</span>
                        </span>
                      </div>
                      <div className="w-full h-2 bg-[#141926] rounded overflow-hidden">
                        <div
                          className="h-full rounded transition-all duration-300"
                          style={{ width: `${pct}%`, backgroundColor: meta.barColor }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Companhia PM / Setor Breakdown */}
              {uniqueCias.length > 0 && (
                <div className="pt-4 mt-4 border-t border-[#1E2536] space-y-2.5">
                  <h4 className="text-xs font-extrabold font-mono uppercase text-[#DFC897] flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-sky-400" />
                    Incidência por Companhia PM (Área Militar)
                  </h4>
                  <div className="space-y-2">
                    {uniqueCias.map((cia) => {
                      const pct = records.length > 0 ? Math.round((cia.count / records.length) * 100) : 0;
                      return (
                        <button
                          key={cia.name}
                          type="button"
                          onClick={() => {
                            setSelectedCiaFilter(cia.name);
                            setSubView('pesquisa');
                          }}
                          className="w-full text-left space-y-1 group cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span className="text-zinc-300 group-hover:text-sky-300 transition">
                              {cia.name}
                            </span>
                            <span className="font-bold text-[#F3EEE4]">
                              {cia.count} <span className="text-zinc-500 font-normal">({pct}%)</span>
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-[#141926] rounded overflow-hidden">
                            <div
                              className="h-full rounded bg-sky-500 transition-all duration-300"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Matrix: Region x Crime Category Heatmap Table */}
          {regionHotspots.length > 0 && (
            <div className="bg-[#0E121B] border border-[#1E2536] rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-extrabold font-mono uppercase text-[#F3EEE4]">
                Matriz de Incidência: Região × Natureza de Destaque
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono text-left border-collapse">
                  <thead>
                    <tr className="bg-[#0B0D12] border-b border-[#1E2536] text-[#DFC897]">
                      <th className="py-2.5 px-3">Bairro / Região</th>
                      {ALL_CATEGORIES.map((cat) => (
                        <th key={cat} className="py-2.5 px-2 text-center whitespace-nowrap">
                          {CATEGORY_META[cat].shortLabel}
                        </th>
                      ))}
                      <th className="py-2.5 px-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2536]">
                    {regionHotspots.slice(0, 20).map((reg) => (
                      <tr
                        key={reg.bairro}
                        onClick={() => {
                          setSelectedBairroFilter(reg.bairro);
                          setSubView('pesquisa');
                        }}
                        className="hover:bg-[#141926] cursor-pointer transition"
                      >
                        <td className="py-2 px-3 font-bold text-[#F3EEE4] whitespace-nowrap">
                          {reg.bairro}
                        </td>
                        {ALL_CATEGORIES.map((cat) => {
                          const val = reg.byCategory[cat] || 0;
                          return (
                            <td key={cat} className="py-2 px-2 text-center">
                              {val > 0 ? (
                                <span
                                  className="inline-block min-w-[26px] px-1.5 py-0.5 rounded font-bold text-white"
                                  style={{
                                    backgroundColor: `${CATEGORY_META[cat].barColor}${
                                      val >= 5 ? 'CC' : val >= 2 ? '88' : '44'
                                    }`,
                                  }}
                                >
                                  {val}
                                </span>
                              ) : (
                                <span className="text-zinc-700">—</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="py-2 px-3 text-right font-extrabold text-[#C4A76E]">
                          {reg.total}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* MANUAL RECORD MODAL */}
      {/* ===================================================================== */}
      {isManualModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0E121B] border border-[#2A344B] rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between p-4 border-b border-[#1E2536]">
              <h3 className="text-sm font-extrabold font-mono uppercase text-[#F3EEE4] flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#C4A76E]" />
                Cadastrar Registro Policial de Destaque
              </h3>
              <button
                type="button"
                onClick={() => setIsManualModalOpen(false)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveManualRecord} className="p-4 space-y-3 text-xs font-mono">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] text-zinc-400 uppercase mb-1">Nº REDS / B.O. *</label>
                  <input
                    required
                    type="text"
                    value={manualForm.numero_bo}
                    onChange={(e) => setManualForm({ ...manualForm, numero_bo: e.target.value })}
                    placeholder="2026-012345678-001"
                    className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-400 uppercase mb-1">Data do Fato</label>
                  <input
                    type="text"
                    value={manualForm.data_fato}
                    onChange={(e) => setManualForm({ ...manualForm, data_fato: e.target.value })}
                    placeholder="DD/MM/AAAA"
                    className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-400 uppercase mb-1">Categoria *</label>
                  <select
                    value={manualForm.categoria}
                    onChange={(e) =>
                      setManualForm({ ...manualForm, categoria: e.target.value as CategoriaDestaque })
                    }
                    className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                  >
                    {ALL_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_META[cat].label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-zinc-400 uppercase mb-1">Natureza / Tipificação</label>
                  <input
                    type="text"
                    value={manualForm.natureza_original}
                    onChange={(e) => setManualForm({ ...manualForm, natureza_original: e.target.value })}
                    placeholder="Ex: Roubo a mão armada, Tráfico ilícito de drogas..."
                    className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-400 uppercase mb-1">Situação / Desfecho</label>
                  <input
                    type="text"
                    value={manualForm.status_prisao}
                    onChange={(e) => setManualForm({ ...manualForm, status_prisao: e.target.value })}
                    placeholder="Ex: Flagrante / Preso / Foragido"
                    className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] text-zinc-400 uppercase mb-1">Bairro *</label>
                  <input
                    required
                    type="text"
                    value={manualForm.bairro}
                    onChange={(e) => setManualForm({ ...manualForm, bairro: e.target.value })}
                    placeholder="Ex: São Benedito"
                    className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-400 uppercase mb-1">Logradouro</label>
                  <input
                    type="text"
                    value={manualForm.logradouro}
                    onChange={(e) => setManualForm({ ...manualForm, logradouro: e.target.value })}
                    placeholder="Rua / Avenida"
                    className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-400 uppercase mb-1">Município</label>
                  <input
                    type="text"
                    value={manualForm.municipio}
                    onChange={(e) => setManualForm({ ...manualForm, municipio: e.target.value })}
                    className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-zinc-400 uppercase mb-1">
                  Envolvidos / Autores / Vulgos (separe por ponto e vírgula ou vírgula)
                </label>
                <input
                  type="text"
                  value={manualForm.envolvidos_raw}
                  onChange={(e) => setManualForm({ ...manualForm, envolvidos_raw: e.target.value })}
                  placeholder="Ex: João da Silva; Vulgo Pedrinho"
                  className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] text-zinc-400 uppercase mb-1">Armas Apreendidas</label>
                  <input
                    type="text"
                    value={manualForm.armas_apreendidas}
                    onChange={(e) => setManualForm({ ...manualForm, armas_apreendidas: e.target.value })}
                    placeholder="Ex: Pistola 9mm"
                    className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-400 uppercase mb-1">Drogas Apreendidas</label>
                  <input
                    type="text"
                    value={manualForm.drogas_apreendidas}
                    onChange={(e) => setManualForm({ ...manualForm, drogas_apreendidas: e.target.value })}
                    placeholder="Ex: 45 pinos cocaína"
                    className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-400 uppercase mb-1">Veículos</label>
                  <input
                    type="text"
                    value={manualForm.veiculos}
                    onChange={(e) => setManualForm({ ...manualForm, veiculos: e.target.value })}
                    placeholder="Ex: CG 160 Preta"
                    className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-zinc-400 uppercase mb-1">Resumo / Histórico do Fato</label>
                <textarea
                  rows={3}
                  value={manualForm.resumo_fato}
                  onChange={(e) => setManualForm({ ...manualForm, resumo_fato: e.target.value })}
                  placeholder="Descreva a dinâmica da ocorrência, características do autor, rota de fuga..."
                  className="w-full bg-[#0B0D12] border border-[#2A344B] rounded px-2.5 py-2 text-[#F3EEE4] outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#1E2536]">
                <button
                  type="button"
                  onClick={() => setIsManualModalOpen(false)}
                  className="px-4 py-2 rounded bg-[#141926] text-zinc-300 hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded bg-[#C4A76E] hover:bg-[#d6ba82] text-black font-extrabold uppercase cursor-pointer"
                >
                  Salvar Registro
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* DELETE CONFIRMATION DIALOG */}
      {/* ===================================================================== */}
      {recordPendingDelete && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0E121B] border border-red-800/70 rounded-lg max-w-md w-full p-5 space-y-4 font-mono">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-[#F3EEE4] uppercase">
                  Remover Registro de Destaque?
                </h4>
                <p className="text-xs text-[#8E9BAE] mt-1">
                  Tem certeza que deseja excluir o registro <strong className="text-white">{recordPendingDelete.numero_bo}</strong> ({recordPendingDelete.natureza_original}) do Banco de Destaques? Esta ação não altera sua planilha original no Google Sheets.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRecordPendingDelete(null)}
                className="px-3.5 py-1.5 rounded bg-[#171E2D] text-zinc-300 text-xs cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteRecord}
                className="px-3.5 py-1.5 rounded bg-red-600 hover:bg-red-500 text-white font-bold text-xs cursor-pointer"
              >
                Confirmar Exclusão
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default HighlightRecordsWindow;
