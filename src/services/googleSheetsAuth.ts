import {
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import { auth } from '../lib/firebase';
import {
  CategoriaDestaque,
  RegistroPolicialDestaque,
  SheetColumnMapping,
} from '../types';

export const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets.readonly',
];

const provider = new GoogleAuthProvider();
SCOPES.forEach((scope) => provider.addScope(scope));

// In-memory access token cache ONLY (never stored in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export const initGoogleSheetsAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        if (onAuthFailure) onAuthFailure();
      }
    } else {
      cachedAccessToken = null;
      if (onAuthFailure) onAuthFailure();
    }
  });
};

export const googleSheetsSignIn = async (): Promise<{
  user: User;
  accessToken: string;
} | null> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Não foi possível obter o token de acesso do Google Sheets.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const getGoogleAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const googleSheetsSignOut = async (): Promise<void> => {
  await auth.signOut();
  cachedAccessToken = null;
};

// ==========================================
// UTF-8 / WINDOWS-1252 MOJIBAKE REPAIR
// ==========================================

const CP1252_MAP: Record<number, number> = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x02dc: 0x98,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x017e: 0x9e,
  0x0178: 0x9f,
};

function decodeChunkCp1252AsUtf8(chunk: string): string {
  if (!chunk || !/[ÃÂâ]/.test(chunk)) return chunk;
  const bytes: number[] = [];
  for (let i = 0; i < chunk.length; i++) {
    const code = chunk.charCodeAt(i);
    if (code <= 0xff) {
      bytes.push(code);
    } else if (CP1252_MAP[code] !== undefined) {
      bytes.push(CP1252_MAP[code]);
    } else {
      return chunk;
    }
  }
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
    return decoded;
  } catch {
    return chunk;
  }
}

export function repairMojibake(str: string): string {
  if (!str || !/[ÃÂâ]/.test(str)) return str;
  // Fast path: try decoding the entire string strictly
  const fullDecoded = decodeChunkCp1252AsUtf8(str);
  if (fullDecoded !== str) return fullDecoded;

  // Fallback: repair token by token (handles strings that have one stray invalid byte like Â¿)
  return str
    .split(/(\s+)/)
    .map((part) => (/[ÃÂâ]/.test(part) ? decodeChunkCp1252AsUtf8(part) : part))
    .join('')
    .replace(/Â¿/g, 'Ê');
}

// ==========================================
// RFC-4180 CSV PARSER (for direct exports)
// ==========================================

export function parseCsvToMatrix(csvText: string): string[][] {
  const cleanText = (csvText || '').replace(/^\uFEFF/, '');
  if (!cleanText.trim()) return [];

  // Detect delimiter from first line (comma vs semicolon)
  const firstLine = cleanText.split(/\r?\n/)[0] || '';
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const delimiter = semiCount > commaCount ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const c = cleanText[i];
    if (inQuotes) {
      if (c === '"' && cleanText[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        inQuotes = false;
      } else {
        field += c;
      }
    } else {
      if (c === '"') {
        inQuotes = true;
      } else if (c === delimiter) {
        row.push(field);
        field = '';
      } else if (c === '\r') {
        // skip CR
      } else if (c === '\n') {
        row.push(field);
        if (row.some((cell) => cell.trim() !== '')) {
          rows.push(row);
        }
        row = [];
        field = '';
      } else {
        field += c;
      }
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) {
      rows.push(row);
    }
  }

  return rows;
}

// ==========================================
// GOOGLE SHEETS API v4 HELPERS
// ==========================================

export interface SpreadsheetTabInfo {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
}

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  sheets: SpreadsheetTabInfo[];
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch && urlMatch[1]) {
    return urlMatch[1];
  }

  if (/^[a-zA-Z0-9-_]{15,}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

export async function fetchSpreadsheetMetadata(
  spreadsheetId: string,
  accessToken: string
): Promise<SpreadsheetMetadata> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=spreadsheetId,properties.title,sheets.properties(sheetId,title,gridProperties)`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('AUTH_EXPIRED');
  }

  if (res.status === 403) {
    throw new Error(
      'Sem permissão para ler esta planilha. Verifique se sua conta Google possui acesso de leitura a ela.'
    );
  }

  if (res.status === 404) {
    throw new Error(
      'Planilha não encontrada. Confira o link ou ID do Google Sheets.'
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Erro ao consultar Google Sheets (${res.status}): ${errText || res.statusText}`);
  }

  const data = await res.json();
  const sheets: SpreadsheetTabInfo[] = Array.isArray(data.sheets)
    ? data.sheets.map((s: any) => ({
        sheetId: s.properties?.sheetId ?? 0,
        title: s.properties?.title || 'Aba sem nome',
        rowCount: s.properties?.gridProperties?.rowCount ?? 0,
        columnCount: s.properties?.gridProperties?.columnCount ?? 0,
      }))
    : [];

  return {
    spreadsheetId: data.spreadsheetId || spreadsheetId,
    title: data.properties?.title || 'Planilha Google Sheets',
    sheets,
  };
}

export async function fetchSheetValues(
  spreadsheetId: string,
  sheetTitle: string,
  accessToken: string
): Promise<string[][]> {
  const escapedTitle = `'${sheetTitle.replace(/'/g, "''")}'`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(escapedTitle)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('AUTH_EXPIRED');
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Erro ao ler aba "${sheetTitle}" (${res.status}): ${errText || res.statusText}`);
  }

  const data = await res.json();
  return Array.isArray(data.values) ? data.values : [];
}

// ==========================================
// SMART COLUMN DETECTION & CLASSIFICATION
// ==========================================

function normalizeHeader(h: string): string {
  return repairMojibake(h || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const EMPTY_COLUMN_MAPPING: SheetColumnMapping = {
  numero_bo: '',
  data_fato: '',
  hora_fato: '',
  natureza_original: '',
  natureza_consumado: '',
  natureza_secundaria: '',
  bairro: '',
  logradouro: '',
  numero_endereco: '',
  municipio: '',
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
  relator_nome: '',
  latitude: '',
  longitude: '',
};

const HEADER_HINT_PATTERNS: RegExp[] = [
  /ocorrencia/,
  /\breds\b/,
  /\bbo\b/,
  /boletim/,
  /data/,
  /\bhora\b/,
  /natureza/,
  /tipific/,
  /crime/,
  /bairro/,
  /logradouro/,
  /endereco/,
  /municipio/,
  /cidade/,
  /historico/,
  /resumo/,
  /relato/,
  /observac/,
  /\bobs\b/,
  /unidade/,
  /\bcia\b/,
  /companhia/,
  /pelotao/,
  /guarnic/,
  /\bvtr\b/,
  /relator/,
  /autor/,
  /infrator/,
  /envolvido/,
  /suspeito/,
  /vitima/,
  /placa/,
  /veiculo/,
  /chassi/,
  /modelo/,
  /marca/,
  /\bcor\b/,
  /especie/,
  /arma/,
  /calibre/,
  /droga/,
  /entorpec/,
  /material/,
  /quantidade/,
  /\bqtd\b/,
  /latitude/,
  /longitude/,
  /situacao/,
  /status/,
];

export function detectHeaderRowIndex(rows: string[][]): number {
  if (!rows || rows.length === 0) return 0;
  const maxScan = Math.min(rows.length, 10);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < maxScan; i++) {
    const row = rows[i] || [];
    const nonEmpty = row.map((c) => (c ?? '').toString().trim()).filter(Boolean);
    if (nonEmpty.length === 0) continue;

    let matchCount = 0;
    for (const cell of nonEmpty) {
      if (cell.length > 80) continue; // long narrative cell is data, not a header
      const norm = normalizeHeader(cell);
      if (!norm) continue;
      if (HEADER_HINT_PATTERNS.some((p) => p.test(norm))) {
        matchCount++;
      }
    }

    // Penalize 1-cell banner title rows; reward rows with multiple distinct short headers
    const score = matchCount * 10 + (nonEmpty.length >= 3 ? Math.min(nonEmpty.length, 12) : 0);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

export function autoDetectColumnMapping(headers: string[]): SheetColumnMapping {
  const mapping: SheetColumnMapping = { ...EMPTY_COLUMN_MAPPING };
  const normalized = headers.map((raw) => ({ raw, norm: normalizeHeader(raw) }));

  const findMatch = (patterns: RegExp[], exclude?: RegExp): string => {
    for (const pattern of patterns) {
      const found = normalized.find(
        (h) => pattern.test(h.norm) && (!exclude || !exclude.test(h.norm))
      );
      if (found) return found.raw;
    }
    return '';
  };

  // Exact REDS/PMMG + generic patterns
  mapping.numero_bo = findMatch(
    [
      /^numero ocorrencia$/,
      /\breds\b/,
      /\bbo\b/,
      /\bn\s*bo\b/,
      /numero.*ocorrencia/,
      /num.*ocorrencia/,
      /\bn\s*ocorrencia\b/,
      /^ocorrencia$/,
      /numero.*bo/,
      /num.*bo/,
      /boletim/,
      /ocorrencia.*num/,
    ],
    /endereco|latitude|longitude|historico|data/
  );

  mapping.data_fato = findMatch(
    [
      /^data hora fato$/,
      /data.*hora/,
      /data.*fato/,
      /dt\s*fato/,
      /data.*ocorrencia/,
      /\bdata\b/,
      /dia/,
      /date/,
    ],
    /nascimento|sync|atualiz/
  );

  mapping.hora_fato = findMatch(
    [/^hora$/, /^hora fato$/, /horario/, /hr\s*fato/, /turno/],
    /data/
  );

  mapping.natureza_original = findMatch(
    [
      /^natureza descricao$/,
      /natureza.*principal/,
      /natureza.*desc/,
      /tipific/,
      /\bnatureza\b/,
      /\bcrime\b/,
      /delito/,
      /categoria/,
      /tipo.*ocorrencia/,
      /tipo.*crime/,
      /modalidade/,
    ],
    /secundar|consumad|tentad/
  );

  mapping.natureza_consumado = findMatch([
    /^natureza consumado$/,
    /consumad/,
    /tentad/,
  ]);

  mapping.natureza_secundaria = findMatch([
    /natureza.*secundar/,
    /secundaria.*desc/,
    /crime.*secundar/,
  ]);

  mapping.bairro = findMatch([
    /^nome bairro$/,
    /\bbairro\b/,
    /comunidade/,
    /vila/,
    /localidade/,
  ]);

  mapping.logradouro = findMatch(
    [/^logradouro nome$/, /logradouro/, /endereco/, /\brua\b/, /avenida/, /\blocal\b/],
    /numero|bairro|municipio/
  );

  mapping.numero_endereco = findMatch([
    /^numero endereco$/,
    /num.*endereco/,
    /numeral/,
    /numero.*imovel/,
  ]);

  mapping.municipio = findMatch([/^nome municipio$/, /municipio/, /cidade/, /comarca/]);

  mapping.regiao_cia = findMatch([
    /^unidade area militar nome$/,
    /unidade.*area.*militar/,
    /area.*militar/,
    /\bcia\b/,
    /companhia/,
    /regiao/,
    /setor/,
    /\baisp\b/,
    /pelotao/,
    /\bbpm\b/,
  ]);

  mapping.envolvidos_raw = findMatch(
    [
      /autor/,
      /infrator/,
      /envolvido/,
      /suspeito/,
      /preso/,
      /conduzido/,
      /vulgo/,
      /acusado/,
      /individ/,
    ],
    /relator|unidade/
  );

  mapping.vitimas = findMatch([/vitima/, /ofendido/, /lesado/]);

  mapping.armas_apreendidas = findMatch([
    /arma/,
    /calibre/,
    /municao/,
    /armamento/,
    /especie.*arma/,
    /tipo.*arma/,
  ]);

  mapping.drogas_apreendidas = findMatch([
    /droga/,
    /entorpec/,
    /substancia/,
    /maconha/,
    /cocaina/,
    /crack/,
    /material.*apreend/,
  ]);

  mapping.veiculos = findMatch([
    /veiculo/,
    /placa/,
    /chassi/,
    /marca.*modelo/,
    /modelo.*veic/,
    /moto/,
    /carro/,
    /automovel/,
  ]);

  mapping.modus_operandi = findMatch([/modus/, /dinamica/, /forma.*atuacao/, /caracterist/]);

  mapping.resumo_fato = findMatch([
    /^historico ocorrencia$/,
    /historico/,
    /resumo/,
    /descricao.*fato/,
    /relato/,
    /narrativa/,
    /observac/,
    /sintese/,
    /detalhe/,
  ]);

  mapping.status_prisao = findMatch([
    /situacao/,
    /status/,
    /prisao/,
    /flagrante/,
    /desfecho/,
    /resultado/,
    /mandado/,
  ]);

  mapping.equipe_responsavel = findMatch(
    [
      /^unidade responsavel registro nome$/,
      /unidade.*responsavel/,
      /relator.*unidade/,
      /equipe/,
      /viatura/,
      /\bvtr\b/,
      /guarnic/,
      /tatico/,
      /comandante/,
    ],
    /area militar/
  );

  mapping.relator_nome = findMatch([/^relator nome$/, /relator.*nome/, /policial.*relator/]);

  mapping.latitude = findMatch([/^numero latitude$/, /\blat\b/, /latitude/]);
  mapping.longitude = findMatch([/^numero longitude$/, /\blng\b/, /\blon\b/, /longitude/]);

  return mapping;
}

function normalizeForClassification(text: string): string {
  return repairMojibake(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifyCrimeCategory(
  natureza: string,
  sheetTitle?: string,
  resumo?: string
): CategoriaDestaque {
  const tabNorm = normalizeForClassification(sheetTitle || '');
  const natNorm = normalizeForClassification(natureza || '');

  // Priority 1: Explicit category named by the spreadsheet tab (e.g., "TRAFICO DE DROGAS",
  // "ARMA DE FOGO", "RECEPTAÇÃO", "VEICULO LOC 2026", "VEICULO ADULTERADO", "HOMICIDIO", etc.)
  const isGenericTab =
    !tabNorm ||
    /^(pagina\s*\d*|sheet\s*\d*|planilha\s*\d*|base|geral|dados|registros|resumo|todos|manual|csv|santa luzia)/.test(
      tabNorm
    );

  if (!isGenericTab) {
    if (/veic.*adulter|adulter.*veic|adulterad|clonad|chassi|sinal.*identific/.test(tabNorm)) {
      return 'VEICULO_ADULTERADO';
    }
    if (/veic.*loc|veic.*recup|loc.*veic|recup.*veic|veiculo\s+loc|localiz.*veic/.test(tabNorm)) {
      return 'VEICULO_LOCALIZADO';
    }
    if (/recepta/.test(tabNorm)) {
      return 'RECEPTACAO';
    }
    if (/arma|armamento|porte.*arma|posse.*arma|munic|desarmamento/.test(tabNorm)) {
      return 'PORTE_ARMA';
    }
    if (/trafic|droga|entorpec/.test(tabNorm)) {
      return 'TRAFICO';
    }
    if (/homicid|latrocin|feminicid|cvli|morte\s+violenta/.test(tabNorm)) {
      return 'HOMICIDIO';
    }
    if (/operac|mandado|batida|blitz/.test(tabNorm)) {
      return 'OPERACAO';
    }
    if (/roubo|assalto/.test(tabNorm)) {
      return 'ROUBO';
    }
    if (/furto/.test(tabNorm)) {
      return 'FURTO';
    }
  }

  // Priority 2: Official REDS natureza_descricao
  if (/homicid|latrocin|feminicid|assassinat|morte violenta|cvli|execuc/.test(natNorm)) {
    return 'HOMICIDIO';
  }
  if (/adulterac.*sinal|sinal.*identific|veic.*adulter|veic.*clonad|remarcac.*chassi/.test(natNorm)) {
    return 'VEICULO_ADULTERADO';
  }
  if (/veic.*localiz|veic.*recuper|localiz.*veic|recuper.*veic|veiculo\s+loc|apreensao.*veic.*(furt|roub)/.test(natNorm)) {
    return 'VEICULO_LOCALIZADO';
  }
  if (/recepta/.test(natNorm)) {
    return 'RECEPTACAO';
  }
  if (/porte.*arma|posse.*arma|arma de fogo|disparo.*arma|apreensao.*arma|desarmamento|municao|comercio ilegal de arma/.test(natNorm)) {
    return 'PORTE_ARMA';
  }
  if (/trafic|entorpec|drogas|posse.*droga|uso.*consumo.*droga|associacao.*trafic/.test(natNorm)) {
    return 'TRAFICO';
  }
  if (/operac|mandado.*prisao|cumprimento.*mandado|batida|blitz|incursao|lei seca|foragido/.test(natNorm)) {
    return 'OPERACAO';
  }
  if (/roubo|assalto|arrastao|mao armada|extorsao/.test(natNorm)) {
    return 'ROUBO';
  }
  if (/furto|arrombamento/.test(natNorm)) {
    return 'FURTO';
  }

  // Priority 3: Secondary check on summary only if neither tab nor natureza classified
  const secondary = normalizeForClassification(resumo || '');
  if (/homicid|latrocin|feminicid/.test(secondary)) return 'HOMICIDIO';
  if (/adulterac.*sinal|sinal identificador de veiculo|veiculo clonado/.test(secondary)) return 'VEICULO_ADULTERADO';
  if (/veiculo.*localizado|veiculo.*recuperado/.test(secondary)) return 'VEICULO_LOCALIZADO';
  if (/crime de receptacao|receptacao/.test(secondary)) return 'RECEPTACAO';
  if (/porte ilegal de arma|posse ilegal de arma|apreensao de arma de fogo/.test(secondary)) return 'PORTE_ARMA';
  if (/trafico ilicito de drogas|trafico de drogas/.test(secondary)) return 'TRAFICO';
  if (/roubo a mao armada|roubo consumado/.test(secondary)) return 'ROUBO';
  if (/furto consumado|furto qualificado/.test(secondary)) return 'FURTO';
  if (/operacao policial/.test(secondary)) return 'OPERACAO';

  return 'OUTROS';
}

export function parseInvolvedNames(raw: string): string[] {
  if (!raw || !raw.trim()) return [];
  const cleaned = repairMojibake(raw)
    .replace(/\b(autores?|infratores?|suspeitos?|presos?|conduzidos?|envolvidos?|vulgos?)\s*[:\-]/gi, '')
    .trim();

  const parts = cleaned
    .split(/[;\n\|\/]+|,\s*(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ])|\be\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-z]{2,})/)
    .map((p) => p.replace(/^\d+[\.\)\-]\s*/, '').trim())
    .filter((p) => p.length >= 2 && !/^(n\/i|nao identificado|desconhecido|ignorado|sem autor|n\/a|-+)$/i.test(p));

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const name of parts) {
    const key = name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(name);
    }
  }
  return unique;
}

// ==========================================
// NARRATIVE INTELLIGENCE EXTRACTION (REDS)
// ==========================================

const STOP_NAMES = new Set([
  'policia militar',
  'policia civil',
  'policia cientifica',
  'instituto medico legal',
  'santa luzia',
  'belo horizonte',
  'sao benedito',
  'vila iris',
  'tres coracoes',
  'pronto atendimento',
  'hospital odilon behrens',
  'hospital risoleta neves',
  'upa sao benedito',
  'delegacia de plantao',
  'tatico movel',
  'comando tatico',
  'nao identificado',
  'rumo ignorado',
  'arma de fogo',
  'via publica',
]);

function isLikelyPersonName(candidate: string): boolean {
  const clean = candidate.trim();
  if (clean.length < 3 || clean.length > 55) return false;
  const norm = clean
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (STOP_NAMES.has(norm)) return false;
  if (/^(o|a|os|as|um|uma|de|do|da|dos|das|que|com|para|pelo|pela|nao|sem|sendo|conforme|segundo)\b/.test(norm)) {
    return false;
  }
  if (/\b(rua|avenida|av\.|bairro|beco|hospital|upa|viatura|placa|calibre|perito|investigador|medico|dra?\.|sargento|sgt|cabo|cb|soldado|sd|tenente|ten|crm|masp|reds|copom|samu)\b/.test(norm)) {
    return false;
  }
  return true;
}

export function extractIntelligenceFromNarrative(narrative: string): {
  suspects: string[];
  weapons: string;
  drugs: string;
  vehicles: string;
  victim: string;
  bairroHint: string;
} {
  if (!narrative || narrative.length < 20) {
    return { suspects: [], weapons: '', drugs: '', vehicles: '', victim: '', bairroHint: '' };
  }

  const text = narrative;
  const suspectsSet = new Map<string, string>();
  const addSuspect = (raw: string) => {
    const cleaned = raw
      .replace(/^["'“”‘’(\s]+|["'“”‘’).,;:\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!isLikelyPersonName(cleaned)) return;
    const key = cleaned
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (!suspectsSet.has(key)) {
      suspectsSet.set(key, cleaned);
    }
  };

  // 1. Extract vulgos / alcunhas / "conhecido como"
  const aliasRegexes = [
    /(?:vulgo|alcunha(?:\s+de)?|conhecido\s+(?:como|pela\s+alcunha\s+de|no\s+meio\s+policial\s+como))\s*["'“”]?([A-ZÁÉÍÓÚÂÊÔÃÕÇa-záéíóúâêôãõç][A-ZÁÉÍÓÚÂÊÔÃÕÇa-záéíóúâêôãõç0-9\s]{1,24}?)["'“”](?=[\s,.;)]|$)/gi,
    /(?:vulgo|alcunha(?:\s+de)?|conhecido\s+como)\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç]{2,18}(?:\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç]{1,14})?)/gi,
  ];
  for (const re of aliasRegexes) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[1]) addSuspect(m[1]);
    }
  }

  // 2. Extract named suspects/authors ("o autor NOME", "suspeito NOME", "autores seriam ...", "envolvidos ... seriam ...")
  const suspectPatterns = [
    /(?:o\s+autor|do\s+autor|o\s+suspeito|do\s+suspeito|possível\s+autor(?:\s+do\s+homic[ií]dio)?(?:\s+como\s+sendo)?|autores\s+seriam|envolvidos(?:\s+no\s+homic[ií]dio)?\s+seriam|identificado\s+como(?:\s+sendo)?)\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç]+(?:\s+(?:de|da|do|dos|das|e)?\s*[A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç]+){1,4})/g,
    /(?:autor|suspeito)\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ]{3,}(?:\s+(?:DE|DA|DO|DOS|DAS)?\s*[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{2,}){1,4})/g,
  ];
  for (const re of suspectPatterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[1]) addSuspect(m[1]);
    }
  }

  // 3. Extract victim
  let victim = '';
  const victimMatch = text.match(
    /v[ií]tima(?:\s+fatal)?(?:,)?\s+(?:foi\s+)?(?:posteriormente\s+)?identificada(?:\s+pelo\s+nome\s+de|\s+como(?:\s+sendo)?)?\s*["']?([A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç]+(?:\s+(?:de|da|do|dos|das|DE|DA|DO|DOS|DAS)?\s*[A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç]+){1,4})/i
  );
  if (victimMatch && victimMatch[1] && isLikelyPersonName(victimMatch[1])) {
    victim = victimMatch[1].trim();
  }

  // 4. Extract weapons / calibres
  const weaponsFound = new Set<string>();
  const weaponChecks: Array<[RegExp, string]> = [
    [/\bfuzil\b/i, 'Fuzil'],
    [/\bpistola\b/i, 'Pistola'],
    [/\brev[oó]lver\b/i, 'Revólver'],
    [/\bespingarda\b/i, 'Espingarda'],
    [/calibre\s*\.?\s*9\s*mm|9\s*mm|9\s*mil[ií]metros/i, 'Cal. 9mm'],
    [/calibre\s*\.?\s*40|\b\.40\b/i, 'Cal. .40'],
    [/calibre\s*\.?\s*380|\b\.380\b/i, 'Cal. .380'],
    [/calibre\s*\.?\s*38\b|\b\.38\b/i, 'Cal. .38'],
    [/calibre\s*\.?\s*45|\b\.45\b/i, 'Cal. .45'],
    [/calibre\s*\.?\s*12\b|\b\.12\b/i, 'Cal. 12'],
    [/\bfaca[s]?\b|\bfacadas\b|\besfaqueamento\b/i, 'Arma Branca (Faca)'],
    [/disparos?\s+de\s+arma\s+de\s+fogo/i, 'Arma de Fogo'],
  ];
  for (const [re, label] of weaponChecks) {
    if (re.test(text)) weaponsFound.add(label);
  }
  // Remove generic "Arma de Fogo" if specific firearm/calibre was detected
  if (weaponsFound.size > 1) weaponsFound.delete('Arma de Fogo');

  // 5. Extract drugs
  const drugsFound = new Set<string>();
  const drugChecks: Array<[RegExp, string]> = [
    [/\bmaconha\b/i, 'Maconha'],
    [/\bcoca[ií]na\b/i, 'Cocaína'],
    [/\bcrack\b/i, 'Crack'],
    [/\bpinos?\b|\bmicrotubos?\b/i, 'Pinos/Microtubos'],
    [/\btr[aá]fico\b/i, 'Vínculo com Tráfico'],
  ];
  for (const [re, label] of drugChecks) {
    if (re.test(text)) drugsFound.add(label);
  }

  // 6. Extract vehicles & license plates
  const vehiclesFound = new Set<string>();
  const vehicleModelRe =
    /\b(Ford\s+EcoSport|Honda\s+(?:Sahara|CG|XRE(?:\s*300)?|Bross?|Civic)|VW\s+Gol|Fiat\s+(?:Uno|Iveco)|Peugeot[\s/]+(?:408|Boxer)|Hyundai|Toyota\s+Hilux|Fazer|Fizer|Motocicleta|Furg[aã]o\/Van)\b/gi;
  let vm: RegExpExecArray | null;
  while ((vm = vehicleModelRe.exec(text)) !== null) {
    if (vm[1]) vehiclesFound.add(vm[1].replace(/\s+/g, ' ').trim());
  }
  // Exclude official rabecão/perícia/police plates if labeled right before, or capture plates generally
  const plateRe = /\b([A-Z]{3}[-\s]?[0-9][A-Z0-9][0-9]{2})\b/g;
  let pm: RegExpExecArray | null;
  while ((pm = plateRe.exec(text)) !== null) {
    const start = Math.max(0, pm.index - 45);
    const before = text.slice(start, pm.index).toLowerCase();
    if (!/(rabec[aã]o|per[ií]cia|fox|pol[ií]cia\s+civil|viatura)/i.test(before)) {
      vehiclesFound.add(`Placa ${pm[1].toUpperCase()}`);
    }
  }

  // 7. Bairro hint (when nome_bairro column is empty)
  let bairroHint = '';
  const bairroMatch = text.match(
    /\bbairro\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç]+(?:\s+(?:de|da|do|dos|das)?\s*[A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç]+){0,3})/i
  );
  if (bairroMatch && bairroMatch[1]) {
    bairroHint = bairroMatch[1].trim();
  } else if (/c[oó]rrego\s+das\s+cal[cç]adas/i.test(text)) {
    bairroHint = 'Córrego das Calçadas';
  }

  return {
    suspects: Array.from(suspectsSet.values()).slice(0, 10),
    weapons: Array.from(weaponsFound).join(', '),
    drugs: Array.from(drugsFound).join(', '),
    vehicles: Array.from(vehiclesFound).slice(0, 5).join(', '),
    victim,
    bairroHint,
  };
}

function normalizeMilitaryArea(raw: string): string {
  const clean = repairMojibake(raw || '').trim();
  if (!clean) return '';
  const ciaMatch = clean.match(/(\d+)\s*[ªa°]?\s*CIA(?:\s*(TM|PM))?/i);
  if (ciaMatch) {
    const num = ciaMatch[1];
    const kind = (ciaMatch[2] || 'PM').toUpperCase();
    return `${num}ª CIA ${kind}`;
  }
  return clean;
}

function parseDateTimeCell(rawDate: string, rawTime?: string): { data: string; hora: string } {
  const d = (rawDate || '').trim();
  let hora = (rawTime || '').trim();
  if (!d) return { data: new Date().toLocaleDateString('pt-BR'), hora };

  // ISO-like: 2026-03-11 16:12:54 or 2026-03-11T16:12:54
  const isoMatch = d.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}:\d{2})(?::\d{2})?)?/);
  if (isoMatch) {
    const yyyy = isoMatch[1];
    const mm = isoMatch[2].padStart(2, '0');
    const dd = isoMatch[3].padStart(2, '0');
    if (!hora && isoMatch[4]) hora = isoMatch[4].padStart(5, '0');
    return { data: `${dd}/${mm}/${yyyy}`, hora };
  }

  // BR date + time: 11/03/2026 16:12:54
  const brMatch = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}:\d{2})(?::\d{2})?)?/);
  if (brMatch) {
    const dd = brMatch[1].padStart(2, '0');
    const mm = brMatch[2].padStart(2, '0');
    const yyyy = brMatch[3].length === 2 ? `20${brMatch[3]}` : brMatch[3];
    if (!hora && brMatch[4]) hora = brMatch[4].padStart(5, '0');
    return { data: `${dd}/${mm}/${yyyy}`, hora };
  }

  return { data: d, hora };
}

function parseCoordinate(raw: string, axis: 'lat' | 'lng'): number | null {
  if (!raw || !raw.trim() || raw.includes('#')) return null;
  const cleaned = raw.trim().replace(',', '.');
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num === 0) return null;
  // Valid geographic bounds for Brazil (guards against malformed Excel values like -438.125)
  if (axis === 'lat' && (num < -35 || num > 6)) return null;
  if (axis === 'lng' && (num < -75 || num > -30)) return null;
  return num;
}

function stableRecordId(
  spreadsheetId: string,
  sheetTitle: string,
  numeroBo: string,
  rowIndex: number,
  usedIdsInSheet: Set<string>
): string {
  const sheetSlug =
    sheetTitle
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 26) || 'aba';
  const cleanBo = (numeroBo || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');

  // Scope IDs by tab so the same REDS listed in multiple tabs (e.g., TRAFICO DE DROGAS + ARMA DE FOGO)
  // is preserved and counted in EVERY tab rather than overwritten!
  let candidate =
    cleanBo.length >= 5
      ? `dest_${sheetSlug}_${cleanBo.toLowerCase()}`
      : `dest_${spreadsheetId.slice(0, 10).replace(/[^a-zA-Z0-9]/g, '')}_${sheetSlug}_r${rowIndex}`;

  // If the exact same REDS appears on multiple rows within the same tab (e.g. 2 weapons or 2 vehicles),
  // append row index so zero rows are ever dropped
  if (usedIdsInSheet.has(candidate)) {
    candidate = `${candidate}_r${rowIndex}`;
  }
  usedIdsInSheet.add(candidate);
  return candidate;
}

export function parseSheetRowsToDestaques(params: {
  rows: string[][];
  mapping: SheetColumnMapping;
  spreadsheetId: string;
  spreadsheetTitle: string;
  sheetTitle: string;
  headerRowIndex?: number;
}): RegistroPolicialDestaque[] {
  const { rows, mapping, spreadsheetId, spreadsheetTitle, sheetTitle } = params;
  if (!rows || rows.length < 2) return [];

  const headerIdx =
    typeof params.headerRowIndex === 'number' && params.headerRowIndex >= 0
      ? params.headerRowIndex
      : detectHeaderRowIndex(rows);

  if (headerIdx + 1 >= rows.length) return [];

  const headers = (rows[headerIdx] || []).map((h) => repairMojibake((h || '').trim()));
  const indexByHeader = new Map<string, number>();
  headers.forEach((h, i) => {
    if (h && !indexByHeader.has(h)) {
      indexByHeader.set(h, i);
    }
  });

  // Also identify supplemental domain columns (for tabs with separate Placa/Marca/Modelo/Cor/Chassi or Arma/Calibre or Droga/Qtd columns)
  const normHeaders = headers.map((h, idx) => ({ raw: h, norm: normalizeHeader(h), idx }));
  const extraVehicleCols = normHeaders.filter((h) =>
    /(placa|marca|modelo|cor\b|chassi|especie.*veic|tipo.*veic|veiculo)/.test(h.norm)
  );
  const extraWeaponCols = normHeaders.filter((h) =>
    /(tipo.*arma|especie.*arma|calibre|armamento|arma|munic|numeracao)/.test(h.norm)
  );
  const extraDrugCols = normHeaders.filter((h) =>
    /(tipo.*droga|substancia|entorpec|droga|maconha|cocaina|crack|quantidade|\bqtd\b|unidade.*medida)/.test(h.norm)
  );

  const getCell = (row: string[], headerName: string): string => {
    if (!headerName) return '';
    const idx = indexByHeader.get(repairMojibake(headerName.trim()));
    if (idx === undefined) return '';
    return repairMojibake((row[idx] ?? '').toString().trim());
  };

  const joinMultiCols = (row: string[], cols: Array<{ raw: string; idx: number }>): string => {
    const parts: string[] = [];
    for (const c of cols) {
      const val = repairMojibake((row[c.idx] ?? '').toString().trim());
      if (val && !val.includes('####') && val !== '-' && val.toLowerCase() !== 'n/a') {
        parts.push(cols.length > 1 ? `${c.raw}: ${val}` : val);
      }
    }
    return parts.join(' • ');
  };

  const nowIso = new Date().toISOString();
  const records: RegistroPolicialDestaque[] = [];
  const usedIdsInSheet = new Set<string>();

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((c) => !(c || '').toString().trim())) continue;

    // Skip repeated header rows or total/summary footer rows (e.g. "TOTAL: 45")
    const firstNonEmpty = row.map((c) => (c || '').toString().trim()).filter(Boolean);
    if (
      firstNonEmpty.length <= 2 &&
      /^(total|subtotal|soma|resumo|quantidade\s+total)\b/i.test(firstNonEmpty[0] || '')
    ) {
      continue;
    }

    const numeroBo = getCell(row, mapping.numero_bo);
    const { data: dataFato, hora: horaFato } = parseDateTimeCell(
      getCell(row, mapping.data_fato),
      getCell(row, mapping.hora_fato)
    );

    const naturezaBase = getCell(row, mapping.natureza_original) || sheetTitle;
    const naturezaConsumado = getCell(row, mapping.natureza_consumado);
    const naturezaSecundaria = getCell(row, mapping.natureza_secundaria);
    const naturezaOriginal = [
      naturezaBase,
      naturezaConsumado ? `(${naturezaConsumado})` : '',
      naturezaSecundaria ? `+ ${naturezaSecundaria}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const logradouroBase = getCell(row, mapping.logradouro);
    const numeroEnd = getCell(row, mapping.numero_endereco);
    const logradouro =
      logradouroBase && numeroEnd && numeroEnd !== '0'
        ? `${logradouroBase}, nº ${numeroEnd}`
        : logradouroBase || (numeroEnd && numeroEnd !== '0' ? `Nº ${numeroEnd}` : '');

    let bairro = getCell(row, mapping.bairro);
    const municipio = getCell(row, mapping.municipio) || 'Santa Luzia';
    const regiaoCiaRaw = getCell(row, mapping.regiao_cia);
    const regiaoCia = normalizeMilitaryArea(regiaoCiaRaw);
    const equipeResponsavel = getCell(row, mapping.equipe_responsavel);
    const relatorNome = getCell(row, mapping.relator_nome);

    let resumoFato = getCell(row, mapping.resumo_fato);
    if (!resumoFato) {
      const extraParts: string[] = [];
      headers.forEach((h, colIdx) => {
        const val = repairMojibake((row[colIdx] ?? '').toString().trim());
        if (val && val.length >= 1 && !val.includes('####')) {
          extraParts.push(`${h || `Col ${colIdx + 1}`}: ${val}`);
        }
      });
      resumoFato = extraParts.slice(0, 10).join(' • ');
    }

    // Automatically extract structured intelligence from REDS narrative when dedicated columns are absent/empty
    const extracted = extractIntelligenceFromNarrative(resumoFato);

    if (!bairro) {
      bairro = extracted.bairroHint || 'Não informado';
    }

    const envolvidosCol = getCell(row, mapping.envolvidos_raw);
    const envolvidosNomes =
      envolvidosCol.length > 0
        ? parseInvolvedNames(envolvidosCol)
        : extracted.suspects;
    const envolvidosRaw = envolvidosCol || extracted.suspects.join('; ');

    const vitimas = getCell(row, mapping.vitimas) || extracted.victim;
    const armas =
      (extraWeaponCols.length > 1 ? joinMultiCols(row, extraWeaponCols) : getCell(row, mapping.armas_apreendidas)) ||
      extracted.weapons;
    const drogas =
      (extraDrugCols.length > 1 ? joinMultiCols(row, extraDrugCols) : getCell(row, mapping.drogas_apreendidas)) ||
      extracted.drugs;
    const veiculos =
      (extraVehicleCols.length > 1 ? joinMultiCols(row, extraVehicleCols) : getCell(row, mapping.veiculos)) ||
      extracted.vehicles;
    const modusOperandi = getCell(row, mapping.modus_operandi);
    const statusPrisao =
      getCell(row, mapping.status_prisao) ||
      (/voz de pris[aã]o|flagrante/i.test(resumoFato)
        ? 'Prisão / Flagrante'
        : /sem suspeitos|n[aã]o h[aá] presos|autoria desconhecida/i.test(resumoFato)
        ? 'Em Apuração'
        : '');

    const latitude = parseCoordinate(getCell(row, mapping.latitude), 'lat');
    const longitude = parseCoordinate(getCell(row, mapping.longitude), 'lng');

    if (
      !numeroBo &&
      !envolvidosRaw &&
      !logradouro &&
      bairro === 'Não informado' &&
      !resumoFato &&
      !veiculos &&
      !armas &&
      !drogas
    ) {
      continue;
    }

    const categoria = classifyCrimeCategory(naturezaBase, sheetTitle, resumoFato);

    records.push({
      id: stableRecordId(spreadsheetId, sheetTitle, numeroBo, i + 1, usedIdsInSheet),
      numero_bo: numeroBo || `SHEET-${sheetTitle.slice(0, 6).toUpperCase()}-${i + 1}`,
      data_fato: dataFato,
      hora_fato: horaFato || '',
      categoria,
      natureza_original: naturezaOriginal,
      natureza_consumado: naturezaConsumado || '',
      natureza_secundaria: naturezaSecundaria || '',
      bairro,
      logradouro,
      municipio,
      regiao_cia: regiaoCia || '',
      envolvidos_nomes: envolvidosNomes,
      envolvidos_raw: envolvidosRaw,
      vitimas,
      armas_apreendidas: armas,
      drogas_apreendidas: drogas,
      veiculos,
      modus_operandi: modusOperandi,
      resumo_fato: resumoFato,
      status_prisao: statusPrisao,
      equipe_responsavel: equipeResponsavel,
      relator_nome: relatorNome,
      latitude,
      longitude,
      fonte_planilha_id: spreadsheetId,
      fonte_planilha_nome: spreadsheetTitle,
      fonte_aba: sheetTitle,
      sincronizado_em: nowIso,
      alimentado_no_app: false,
      infratores_vinculados_ids: [],
    });
  }

  return records;
}
