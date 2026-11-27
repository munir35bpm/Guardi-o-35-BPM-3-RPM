import { db } from '../backend/db.js';
import type {
  IntelligenceAnalysisResult,
  SuspectWithDetails,
  RegistroPolicialDestaque,
  RegistroDestaqueCorrelato,
  SubscoresCaracteristicos,
} from '../types.js';

export interface IntelligenceFilters {
  tatuagens?: string;
  cicatrizes?: string;
  sinais_particulares?: string;
  cor_pele?: string;
  compleicao?: string;
  altura_faixa?: string;
  veiculo?: string;
  armas?: string;
  bairro?: string;
  faccao?: string;
}

const STOPWORDS = new Set([
  'DE', 'DA', 'DO', 'DAS', 'DOS', 'EM', 'NO', 'NA', 'NOS', 'NAS', 'UM', 'UMA',
  'UNS', 'UMAS', 'COM', 'SEM', 'POR', 'PARA', 'QUE', 'FOI', 'ERA', 'ESTAVA',
  'POSSUI', 'TEM', 'TINHA', 'TIPO', 'COMO', 'ONDE', 'SEU', 'SUA', 'DOS', 'AOS',
  'ENTRE', 'SOBRE', 'APOS', 'ANTES', 'DESDE', 'ATE', 'PELO', 'PELA', 'PELOS',
  'PELAS', 'NAO', 'SIM', 'SER', 'TER', 'MAIS', 'MENOS', 'MUITO', 'POUCO',
  'INDIVIDUO', 'SUSPEITO', 'AUTOR', 'HOMEM', 'RAPAZ', 'ELEMENTO', 'SUJEITO',
  'MASCULINO', 'SEXO', 'COR', 'PELE', 'TATUAGEM', 'TATUAGENS', 'CICATRIZ',
  'CICATRIZES', 'SINAL', 'SINAIS', 'ALTURA', 'APROXIMADA', 'CERCA', 'MEDIO',
]);

// Rich Brazilian police forensic dictionaries
const TATTOO_MOTIFS: Array<{ canonical: string; patterns: string[] }> = [
  { canonical: 'PALHACO/CORINGA', patterns: ['PALHACO', 'CORINGA', 'CHUCKY', 'JOKER', 'CLOWN'] },
  { canonical: 'CARPA/ORIENTAL', patterns: ['CARPA', 'DRAGAO', 'SAMURAI', 'GUEIXA', 'ORIENTAL', 'KOI'] },
  { canonical: 'TEIA DE ARANHA', patterns: ['TEIA', 'ARANHA'] },
  { canonical: 'CRUZ/RELIGIOSA', patterns: ['CRUZ', 'TERCO', 'CRUCIFIXO', 'JESUS', 'CRISTO', 'NOSSA SENHORA', 'SANTA', 'SANTO', 'ORACAO', 'SALMO', 'FE'] },
  { canonical: 'CAVEIRA/MORTE', patterns: ['CAVEIRA', 'CRANIO', 'CEIFADOR', 'MORTE', 'ESQUELETO'] },
  { canonical: 'ARMA/FUZIL', patterns: ['FUZIL', 'PISTOLA', 'REVOLVER', 'ARMA', 'METRALHADORA', 'AK', 'AR15', 'BALA', 'CARTUCHO'] },
  { canonical: 'COROA/DIAMANTE', patterns: ['COROA', 'DIAMANTE', 'JOIA', 'CIFRAO', 'DINHEIRO', 'NOTAS', 'DOLAR'] },
  { canonical: 'ESTRELA', patterns: ['ESTRELA', 'ESTRELAS'] },
  { canonical: 'LAGRIMA/OLHO', patterns: ['LAGRIMA', 'LAGRIMAS', 'OLHO', 'OLHOS'] },
  { canonical: 'ANIMAL/FERA', patterns: ['LEAO', 'LOBO', 'TIGRE', 'PANTERA', 'AGUIA', 'COBRA', 'SERPENTE', 'ESCORPIAO', 'PITBULL', 'TUBARAO', 'CORUJA'] },
  { canonical: 'ROSA/FLOR', patterns: ['ROSA', 'FLOR', 'FLORES', 'LOTUS'] },
  { canonical: 'ANJO/ASA', patterns: ['ANJO', 'ASA', 'ASAS', 'QUERUBIM', 'ARCANJO'] },
  { canonical: 'TRIBAL/MAORI', patterns: ['TRIBAL', 'MAORI', 'FECHADO', 'FECHAMENTO', 'MANGA'] },
  { canonical: 'ESCRITA/NOME', patterns: ['ESCRITA', 'ESCRITO', 'NOME', 'LETRAS', 'FRASE', 'DATA', 'INICIAIS', 'NUMERO', 'NUMEROS', 'CALIGRAFIA'] },
  { canonical: 'RELOGIO/CARTA/JOGO', patterns: ['RELOGIO', 'AMPULHETA', 'CARTA', 'BARALHO', 'DADO', 'DADOS', 'MASCARA', 'CHORA AGORA', 'RI DEPOIS'] },
  { canonical: 'FACCAO/SIGLA', patterns: ['1533', 'PCC', 'CV', 'TCP', 'ADA', 'VIDA LOKA', 'VIDA LOCA', 'TREM BALA', 'TDB'] },
];

const BODY_ZONES: Array<{ canonical: string; patterns: string[] }> = [
  { canonical: 'PESCOCO/NUCA', patterns: ['PESCOCO', 'NUCA', 'GARGANTA', 'GOGÓ', 'GOGO'] },
  { canonical: 'ROSTO/FACE', patterns: ['ROSTO', 'FACE', 'TESTA', 'BOCHECHA', 'SOBRANCELHA', 'OLHO', 'OLHOS', 'QUEIXO', 'MAXILAR', 'ORELHA'] },
  { canonical: 'BRACO/ANTEBRACO', patterns: ['BRACO', 'BRACOS', 'ANTEBRACO', 'ANTEBRACOS', 'BICEPS', 'OMBRO', 'COTOVELO'] },
  { canonical: 'MAO/DEDOS/PULSO', patterns: ['MAO', 'MAOS', 'DEDO', 'DEDOS', 'PULSO', 'PUNHO'] },
  { canonical: 'PEITO/TORAX', patterns: ['PEITO', 'TORAX', 'ABDOMEN', 'BARRIGA', 'COSTELA', 'CLAVICULA'] },
  { canonical: 'COSTAS', patterns: ['COSTAS', 'DORSO', 'OMBRO', 'LOMBAR'] },
  { canonical: 'PERNA/PANTURRILHA', patterns: ['PERNA', 'PERNAS', 'COXA', 'CANELA', 'PANTURRILHA', 'BATATA', 'JOELHO', 'TORNOZELO', 'PE'] },
];

const SCAR_TYPES: Array<{ canonical: string; patterns: string[] }> = [
  { canonical: 'PERFURAÇÃO/TIRO (PAF)', patterns: ['TIRO', 'PAF', 'BALA', 'DISPARO', 'PROJETIL', 'PERFURACAO'] },
  { canonical: 'CORTE/FACA', patterns: ['CORTE', 'FACA', 'FACADA', 'LAMINA', 'NAVALHA', 'CIRURGIA', 'PONTOS'] },
  { canonical: 'QUEIMADURA', patterns: ['QUEIMADURA', 'QUEIMADO', 'FOGO', 'ACIDO'] },
  { canonical: 'ROSTO/SOBRANCELHA', patterns: ['ROSTO', 'FACE', 'SOBRANCELHA', 'TESTA', 'QUEIXO', 'LABIO', 'NARIZ', 'BOCHECHA'] },
  { canonical: 'BRACO/MAO', patterns: ['BRACO', 'ANTEBRACO', 'MAO', 'DEDO', 'OMBRO'] },
  { canonical: 'ABDOMEN/TORAX/COSTAS', patterns: ['ABDOMEN', 'BARRIGA', 'PEITO', 'TORAX', 'COSTAS', 'PESCOCO'] },
  { canonical: 'PERNA/JOELHO', patterns: ['PERNA', 'COXA', 'JOELHO', 'CANELA', 'PE'] },
];

const PARTICULAR_SIGN_GROUPS: Array<{ canonical: string; patterns: string[] }> = [
  { canonical: 'DENTE DE OURO/FALHA DENTÁRIA', patterns: ['DENTE DE OURO', 'DENTE', 'BANGUELO', 'FALHA NOS DENTES', 'APARELHO'] },
  { canonical: 'CLADICAÇÃO/MANCO/MULETA', patterns: ['MANCO', 'MANCANDO', 'MULETA', 'DEFICIENCIA', 'PROTESE', 'CADEIRANTE'] },
  { canonical: 'CALVÍCIE/CARECA', patterns: ['CARECA', 'CALVO', 'RASPADO', 'CABECA RASPADA'] },
  { canonical: 'CABELO DESCOLORIDO/TRANÇA/DREAD', patterns: ['LOIRO', 'DESCOLORIDO', 'NEVOU', 'PLATINADO', 'DREAD', 'TRANCA', 'BLACK POWER', 'MOICANO', 'BIGODE', 'CAVANHAQUE', 'BARBA'] },
  { canonical: 'PIERCING/BRINCO/ALARGADOR', patterns: ['BRINCO', 'PIERCING', 'ALARGADOR', 'ARGOLA'] },
  { canonical: 'ESTRABISMO/OLHOS', patterns: ['VESGO', 'ESTRABICO', 'OLHO CLARO', 'OLHO VERDE', 'OLHO AZUL', 'OCULOS'] },
  { canonical: 'VERRUGA/PINTA/MANCHA', patterns: ['VERRUGA', 'PINTA', 'MANCHA', 'SINAL NO ROSTO', 'VITILIGO'] },
];

function normalizeText(text: string): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasAnyWord(text: string, words: string[]): boolean {
  if (!text) return false;
  return words.some((w) => {
    const clean = normalizeText(w);
    if (!clean) return false;
    if (clean.includes(' ')) {
      return text.includes(clean);
    }
    const regex = new RegExp(`(?:^|[^A-Z0-9])${escapeRegExp(clean)}(?:$|[^A-Z0-9])`);
    return regex.test(text);
  });
}

function extractSignificantTokens(text: string): string[] {
  const norm = normalizeText(text);
  if (!norm) return [];
  const raw = norm.split(/[^A-Z0-9]+/).filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  return Array.from(new Set(raw));
}

function splitAliases(vulgo?: string): string[] {
  if (!vulgo) return [];
  return vulgo
    .split(/[/,;|()]+/)
    .map((part) => normalizeText(part))
    .filter((part) => part.length >= 2 && part !== 'SEM VULGO' && part !== 'NAO INFORMADO');
}

function canonicalSkinTone(raw: string): 'NEGRA' | 'PARDA' | 'BRANCA' | '' {
  const t = normalizeText(raw);
  if (!t) return '';
  if (hasAnyWord(t, ['PRETO', 'PRETA', 'NEGRO', 'NEGRA', 'ESCURO', 'ESCURA', 'RETINTO'])) return 'NEGRA';
  if (hasAnyWord(t, ['PARDO', 'PARDA', 'MORENO', 'MORENA', 'MULATO', 'MULATA', 'TRIGUEIRO'])) return 'PARDA';
  if (hasAnyWord(t, ['BRANCO', 'BRANCA', 'CLARO', 'CLARA', 'LOIRO', 'RUIVO'])) return 'BRANCA';
  return '';
}

function canonicalComplexion(raw: string): 'DELGADA' | 'MEDIA' | 'ATLETICA' | 'ROBUSTA' | '' {
  const t = normalizeText(raw);
  if (!t) return '';
  if (hasAnyWord(t, ['MAGRO', 'MAGRA', 'DELGADO', 'DELGADA', 'ESGUIO', 'FINO', 'MAGRICELA'])) return 'DELGADA';
  if (hasAnyWord(t, ['ATLETICO', 'ATLETICA', 'FORTE', 'MUSCULOSO', 'MALHADO', 'DEFINIDO'])) return 'ATLETICA';
  if (hasAnyWord(t, ['GORDO', 'GORDA', 'OBESO', 'OBESA', 'ROBUSTO', 'ROBUSTA', 'FORTE/OBESO', 'FORTE/ROBUSTO', 'CHEIO', 'FORTE E ALTO'])) return 'ROBUSTA';
  if (hasAnyWord(t, ['MEDIO', 'MEDIA', 'MEDIANO', 'MEDIANA', 'NORMAL', 'REGULAR'])) return 'MEDIA';
  return '';
}

function parseHeightMeters(rawText: string, alturaFaixa?: string): { exact?: number; range?: 'BAIXO' | 'MEDIO' | 'ALTO' } {
  const combined = `${rawText || ''} ${alturaFaixa || ''}`;
  const exactMatch = combined.match(/\b(1[.,][4-9]\d|2[.,][0-1]\d)\s*(?:M|METROS?)?\b/i);
  if (exactMatch) {
    const val = parseFloat(exactMatch[1].replace(',', '.'));
    if (!Number.isNaN(val) && val >= 1.4 && val <= 2.2) {
      return { exact: val };
    }
  }
  const cmMatch = combined.match(/\b(1[4-9]\d|20\d)\s*CM\b/i);
  if (cmMatch) {
    const val = parseInt(cmMatch[1], 10) / 100;
    return { exact: val };
  }

  const normFaixa = normalizeText(alturaFaixa || '');
  if (normFaixa.includes('BAIXO')) return { range: 'BAIXO' };
  if (normFaixa.includes('ALTO')) return { range: 'ALTO' };
  if (normFaixa.includes('MEDIO') || normFaixa.includes('MEDIANA')) return { range: 'MEDIO' };

  const norm = normalizeText(rawText || '');
  if (hasAnyWord(norm, ['ESTATURA BAIXA', 'BAIXINHO', 'BAIXO'])) return { range: 'BAIXO' };
  if (hasAnyWord(norm, ['ESTATURA ALTA', 'ALTÃO', 'ALTO'])) return { range: 'ALTO' };
  if (hasAnyWord(norm, ['ESTATURA MEDIA', 'ALTURA MEDIA', 'MEDIANO'])) return { range: 'MEDIO' };
  return {};
}

function extractMatchingGroups(text: string, groups: Array<{ canonical: string; patterns: string[] }>): string[] {
  const norm = normalizeText(text);
  if (!norm) return [];
  const hits: string[] = [];
  for (const g of groups) {
    if (hasAnyWord(norm, g.patterns)) {
      hits.push(g.canonical);
    }
  }
  return hits;
}

function clamp(v: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

/**
 * High-precision deterministic criminal intelligence engine (35º BPM / PMMG).
 * Cross-references narrative, structured physical/tattoo/scar/vehicle/weapon/territory filters,
 * photo gallery descriptions, accomplice links, AND Google Sheets highlight records.
 */
export function analyzeCrimeIntelligenceLocally(
  narrative: string,
  customSuspects?: SuspectWithDetails[],
  coords?: { lat: number; lng: number },
  filters?: IntelligenceFilters,
  registrosDestaque?: RegistroPolicialDestaque[]
): IntelligenceAnalysisResult {
  const safeNarrative = narrative || '';
  const normNarrative = normalizeText(safeNarrative);

  const filterSummaryParts: string[] = [];
  if (filters?.tatuagens) filterSummaryParts.push(`TATUAGEM: ${filters.tatuagens}`);
  if (filters?.cicatrizes) filterSummaryParts.push(`CICATRIZ: ${filters.cicatrizes}`);
  if (filters?.sinais_particulares) filterSummaryParts.push(`SINAIS: ${filters.sinais_particulares}`);
  if (filters?.cor_pele) filterSummaryParts.push(`PELE: ${filters.cor_pele}`);
  if (filters?.compleicao) filterSummaryParts.push(`COMPLEICAO: ${filters.compleicao}`);
  if (filters?.altura_faixa) filterSummaryParts.push(`ALTURA: ${filters.altura_faixa}`);
  if (filters?.veiculo) filterSummaryParts.push(`VEICULO: ${filters.veiculo}`);
  if (filters?.armas) filterSummaryParts.push(`ARMAS: ${filters.armas}`);
  if (filters?.bairro) filterSummaryParts.push(`BAIRRO: ${filters.bairro}`);
  if (filters?.faccao) filterSummaryParts.push(`FACCAO: ${filters.faccao}`);

  const fullText = normalizeText(`${safeNarrative} ${filterSummaryParts.join(' ')}`);

  // 1. Tipificação Penal
  let tipificacao = 'Fato Policial / Investigação em Triagem';
  if (hasAnyWord(fullText, ['HOMICIDIO', 'SEM VIDA', 'MORTO', 'CADAVER', 'EXECUCAO', 'BALAS', 'PERFURACOES', 'TIROS', 'DISPAROS'])) {
    tipificacao = 'Homicídio Consumado / Tentado (Art. 121 CP)';
  } else if (hasAnyWord(fullText, ['CARGA', 'CAMINHAO', 'TELEVISORES', 'CARRETA', 'MERCADORIA'])) {
    tipificacao = 'Roubo de Carga (Art. 157 §2º CP)';
  } else if (hasAnyWord(fullText, ['ROUBO', 'ASSALTO', 'ASSALTARAM', 'ABORDADA', 'ABORDADO', 'TOMOU', 'SUBTRAIU MEDIANTE'])) {
    tipificacao = 'Roubo a Mão Armada / Transeunte (Art. 157 CP)';
  } else if (hasAnyWord(fullText, ['TRAFICO', 'DROGAS', 'COCAINA', 'CRACK', 'MACONHA', 'ENTORPECENTE', 'BOCA DE FUMO', 'PINOS', 'BUCHAS'])) {
    tipificacao = 'Tráfico Ilícito de Entorpecentes (Art. 33 Lei 11.343/06)';
  } else if (hasAnyWord(fullText, ['FURTO', 'ARROMBAMENTO', 'FURTOU', 'INVADIU'])) {
    tipificacao = 'Furto Qualificado (Art. 155 CP)';
  } else if (hasAnyWord(fullText, ['PORTE', 'POSSE', 'ARMA DE FOGO', 'PISTOLA', 'REVOLVER', 'FUZIL'])) {
    tipificacao = 'Porte / Posse Ilegal de Arma de Fogo (Lei 10.826/03)';
  } else if (hasAnyWord(fullText, ['RECEPTACAO', 'CLONADO', 'ADULTERADO', 'CHASSI'])) {
    tipificacao = 'Receptação / Adulteração de Veículo (Art. 180 / 311 CP)';
  }

  // 2. Localização (35º BPM - Santa Luzia/MG)
  let municipio = 'Santa Luzia - MG';
  let bairro = filters?.bairro || 'Não especificado no relato';
  let logradouro = '';

  const knownBairros = [
    'BOM DESTINO', 'PALMITAL', 'SAO BENEDITO', 'DUQUESA', 'CRISTINA', 'BARONESA',
    'ASTECA', 'FRIMISA', 'CENTRO', 'ADEODATO', 'LONDRINA', 'MORADA DOS NOBRES',
    'CAMPAO', 'CONJUNTO PALMITAL', 'SAO COSME', 'CARREIRA COMPRIDA', 'BELA VISTA',
    'INDUSTRIAL AMERICANO', 'BONANZA', 'CHACARAS', 'SANTA RITA', 'NOVO CENTRO',
    'BOA ESPERANCA', 'PONTE GRANDE', 'VILA NOVA', 'HELIOPOLIS', 'BRAS', 'PARAISOPOLIS',
  ];

  if (!filters?.bairro) {
    for (const b of knownBairros) {
      if (fullText.includes(b)) {
        bairro = b.split(' ').map((w) => w.charAt(0) + w.slice(1).toLowerCase()).join(' ');
        if (['HELIOPOLIS', 'BRAS', 'PARAISOPOLIS'].includes(b)) {
          municipio = 'São Paulo - SP';
        }
        break;
      }
    }
  }

  const streetRegex = /(?:RUA|AVENIDA|AV\.?|ESTRADA|BECO|TRAVESSA|RODOVIA|PRACA)\s+[A-ZÀ-Ú0-9\s.'-]+?(?=,|\.|;|(?:\s+(?:ONDE|NO|NA|BAIRRO|EM|SENTIDO|COM|QUE|EVADIU))|$)/i;
  const streetMatch = safeNarrative.match(streetRegex);
  if (streetMatch) {
    logradouro = streetMatch[0].trim();
  }

  if (bairro === 'Não especificado no relato' && logradouro) {
    const normLog = normalizeText(logradouro);
    if (normLog.includes('CASSIMIRO DE ABREU') || normLog.includes('SENHOR DO BONFIM') || normLog.includes('BONFIM')) {
      bairro = 'São Benedito';
    } else if (normLog.includes('PEQUIZEIRO') || normLog.includes('IMBAUBA') || normLog.includes('JEQUITIBA')) {
      bairro = 'Bom Destino';
    } else if (normLog.includes('FRIMISA') || normLog.includes('BRASILIA')) {
      bairro = 'São Benedito / Frimisa';
    }
  }

  // 3. Extração estruturada de características declaradas
  const targetSkin = canonicalSkinTone(filters?.cor_pele || '') || canonicalSkinTone(normNarrative);
  const peleLabel =
    targetSkin === 'NEGRA'
      ? 'Negra / Preta'
      : targetSkin === 'PARDA'
      ? 'Parda / Morena'
      : targetSkin === 'BRANCA'
      ? 'Branca / Clara'
      : 'Não declarada';

  const targetComplexion = canonicalComplexion(filters?.compleicao || '') || canonicalComplexion(normNarrative);
  const compleicaoLabel =
    targetComplexion === 'DELGADA'
      ? 'Magra / Delgada'
      : targetComplexion === 'ATLETICA'
      ? 'Atlética / Forte'
      : targetComplexion === 'ROBUSTA'
      ? 'Robusta / Obesa'
      : targetComplexion === 'MEDIA'
      ? 'Média'
      : 'Não declarada';

  const targetHeight = parseHeightMeters(safeNarrative, filters?.altura_faixa);
  const alturaLabel = targetHeight.exact
    ? `${targetHeight.exact.toFixed(2).replace('.', ',')}m`
    : targetHeight.range === 'BAIXO'
    ? 'Baixa (< 1,68m)'
    : targetHeight.range === 'ALTO'
    ? 'Alta (> 1,78m)'
    : targetHeight.range === 'MEDIO'
    ? 'Mediana (1,68m – 1,78m)'
    : '';

  // Vestimentas
  const roupas: string[] = [];
  const roupaPatterns = [
    /(?:BLUSA(?:\s+DE\s+FRIO)?|MOLETOM|CAMISA|CAMISETA|JAQUETA|CASACO|BERMUDA|CALCA|SHORT|BONE|TOUCA|CAPUZ|TENIS|CHINELO)(?:\s+(?:PRETA|PRETO|CINZA|BRANCA|BRANCO|AZUL|VERMELHA|VERMELHO|VERDE|AMARELA|ESCURA|ESCURO|LISTRADA|ESTAMPADA|DE\s+TIME|FLAMENGO|ATLETICO|CRUZEIRO))*/gi,
  ];
  for (const regex of roupaPatterns) {
    const matches = safeNarrative.match(regex);
    if (matches) {
      matches.forEach((m) => roupas.push(m.trim()));
    }
  }
  const vestimentas = roupas.length > 0 ? Array.from(new Set(roupas)).join(', ') : 'Não declarada';

  // Rota de fuga
  let rotaFuga = '';
  const fugaMatch = safeNarrative.match(/(?:EVADIU|FUGIU|SEGUIU|TOMOU RUMO|CORREU)\s+(?:SENTIDO|PARA|RUMO\s+A|EM\s+DIRECAO\s+A|PELA|PELO)?\s*([^.,;\n]+)/i);
  if (fugaMatch) {
    rotaFuga = fugaMatch[0].trim();
  }

  // Tatuagens extraídas (texto + filtros)
  const tatNarrativeFragments: string[] = [];
  const tatRegex = /TATUAGE(?:M|NS)\s+(?:DE\s+|NO\s+|NA\s+|NOS\s+|NAS\s+|VISIVEL\s+DE\s+)?[^.,;\n]{2,60}/gi;
  const tatMatches = safeNarrative.match(tatRegex);
  if (tatMatches) {
    tatMatches.forEach((m) => tatNarrativeFragments.push(m.trim()));
  }
  const combinedTattooText = [filters?.tatuagens || '', ...tatNarrativeFragments].filter(Boolean).join('; ');
  const targetTattooMotifs = extractMatchingGroups(
    `${filters?.tatuagens || ''} ${tatNarrativeFragments.join(' ')} ${normNarrative}`,
    TATTOO_MOTIFS
  );
  // Only extract anatomical zones from tattoo-specific text OR when narrative explicitly mentions tattoo/desenho
  const tattooZoneSource = filters?.tatuagens
    ? `${filters.tatuagens} ${tatNarrativeFragments.join(' ')}`
    : tatNarrativeFragments.join(' ');
  const targetTattooZones = extractMatchingGroups(tattooZoneSource, BODY_ZONES);

  // Cicatrizes extraídas (texto + filtros)
  const cicNarrativeFragments: string[] = [];
  const cicRegex = /(?:CICATRIZ(?:ES)?|MARCA\s+DE\s+TIRO|QUEIMADURA|CORTE\s+NO|CORTE\s+NA)[^.,;\n]{0,55}/gi;
  const cicMatches = safeNarrative.match(cicRegex);
  if (cicMatches) {
    cicMatches.forEach((m) => cicNarrativeFragments.push(m.trim()));
  }
  const combinedScarText = [filters?.cicatrizes || '', ...cicNarrativeFragments].filter(Boolean).join('; ');
  const targetScarTypes = extractMatchingGroups(combinedScarText, SCAR_TYPES);

  // Sinais particulares
  const combinedSignsText = `${filters?.sinais_particulares || ''} ${filters?.cicatrizes || ''} ${safeNarrative}`;
  const targetSignGroups = extractMatchingGroups(combinedSignsText, PARTICULAR_SIGN_GROUPS);

  // Armas e Veículos
  const armasList: string[] = [];
  if (filters?.armas) armasList.push(filters.armas);
  const armaKeywords: Array<[string, string[]]> = [
    ['Pistola .380 / 9mm', ['PISTOLA', '380', '9MM', '.40', 'GLOCK', 'PT']],
    ['Revólver .38', ['REVOLVER', '.38', 'TRINTA E OITO']],
    ['Fuzil / Arma Longa', ['FUZIL', '556', '762', 'ESPINGARDA', 'ESCOPETA', 'SUBMETRALHADORA']],
    ['Arma Branca (Faca/Canivete)', ['FACA', 'CANIVETE', 'FACAO', 'ARMA BRANCA']],
    ['Simulacro / Alusão de Arma', ['SIMULACRO', 'ALUSAO', 'ARMA DE FOGO', 'ARMADO', 'ARMADOS']],
  ];
  for (const [label, pats] of armaKeywords) {
    if (hasAnyWord(normNarrative, pats) && !armasList.some((a) => normalizeText(a).includes(normalizeText(label.split(' ')[0])))) {
      armasList.push(label);
    }
  }

  const veiculosList: string[] = [];
  if (filters?.veiculo) veiculosList.push(filters.veiculo);
  const plateMatch = safeNarrative.match(/\b([A-Z]{3}[-]?\d[A-Z0-9]\d{2})\b/i);
  if (plateMatch) veiculosList.push(`Placa ${plateMatch[1].toUpperCase()}`);
  const veicKeywords: Array<[string, string[]]> = [
    ['Motocicleta', ['MOTO', 'MOTOCICLETA', 'TITAN', 'FAN', 'CG', 'XRE', 'BROS', 'HORNET', 'CB300', 'TWISTER', 'POP', 'BIZ', 'FAZER']],
    ['Automóvel', ['CARRO', 'PALIO', 'GOL', 'ONIX', 'HB20', 'UNO', 'CORSA', 'CIVIC', 'COROLLA', 'VOYAGE', 'FIESTA', 'SIENA', 'STRADA', 'SAVEIRO', 'FOX', 'SANDERO', 'SUV']],
    ['Van / Utilitário', ['VAN', 'SPRINTER', 'FIORINO', 'KOMBI', 'DUCATO']],
    ['Bicicleta', ['BICICLETA', 'BIKE']],
  ];
  for (const [label, pats] of veicKeywords) {
    if (hasAnyWord(normNarrative, pats) && !veiculosList.some((v) => normalizeText(v).includes(normalizeText(label)))) {
      veiculosList.push(label);
    }
  }

  const armasVeiculosSummary =
    [...armasList, ...veiculosList].filter(Boolean).join(' • ') || 'Não especificado no relato';

  // 4. Carregar base de suspeitos
  const suspects: SuspectWithDetails[] =
    customSuspects && customSuspects.length > 0
      ? customSuspects
      : (db.infratores
          .map((i) => db.getInfratorFull(i.id))
          .filter(Boolean) as SuspectWithDetails[]);

  const targetFaccao = normalizeText(filters?.faccao || '');
  const targetBairroNorm = normalizeText(filters?.bairro || (bairro !== 'Não especificado no relato' ? bairro : ''));
  const targetLogradouroTokens = extractSignificantTokens(logradouro);
  const targetFugaTokens = extractSignificantTokens(rotaFuga);
  const targetVehicleTokens = extractSignificantTokens(`${filters?.veiculo || ''} ${veiculosList.join(' ')}`);
  const targetWeaponTokens = extractSignificantTokens(`${filters?.armas || ''} ${armasList.join(' ')}`);
  const targetTattooFreeTokens = extractSignificantTokens(combinedTattooText);
  const targetScarFreeTokens = extractSignificantTokens(combinedScarText);
  const targetSignsFreeTokens = extractSignificantTokens(filters?.sinais_particulares || '');

  const hasAnyPhysicalCriteria = Boolean(
    targetSkin || targetComplexion || targetHeight.exact || targetHeight.range
  );
  const hasAnyMarkCriteria = Boolean(
    targetTattooMotifs.length > 0 ||
      targetTattooZones.length > 0 ||
      targetTattooFreeTokens.length > 0 ||
      targetScarTypes.length > 0 ||
      targetScarFreeTokens.length > 0 ||
      targetSignGroups.length > 0 ||
      targetSignsFreeTokens.length > 0
  );

  // 5. Scoring forense multi-eixo para cada suspeito
  const scoredSuspects = suspects.map((s) => {
    const convergentes: string[] = [];
    const divergentes: string[] = [];

    const fis = s.fisicas;
    const galleryText = (s.galeria_fotos || [])
      .map((g) => `${g.tipo || ''} ${g.descricao || ''}`)
      .join(' ');
    const suspectTattooCorpus = normalizeText(`${fis?.tatuagens_detalhes || ''} ${galleryText}`);
    const suspectScarCorpus = normalizeText(`${fis?.cicatrizes || ''} ${galleryText}`);
    const suspectSignsCorpus = normalizeText(
      `${fis?.sinais_particulares || ''} ${fis?.cicatrizes || ''} ${fis?.tatuagens_detalhes || ''} ${galleryText}`
    );

    const suspectFullText = normalizeText(
      [
        s.nome_completo,
        s.vulgo,
        s.gangue_faccao,
        fis?.tatuagens_detalhes,
        fis?.cicatrizes,
        fis?.sinais_particulares,
        galleryText,
        ...s.enderecos.map((e) => `${e.logradouro} ${e.bairro} ${e.cidade}`),
        ...s.ocorrencias.map((o) => `${o.tipificacao_penal} ${o.modus_operandi} ${o.armas_utilizadas} ${o.veiculo_utilizado} ${o.descricao_fato}`),
      ].join(' ')
    );

    // Axis A: Direct Identity / Alias Match (up to 45 bonus)
    let identityBonus = 0;
    const aliases = splitAliases(s.vulgo);
    const matchedAlias = aliases.find((alias) => alias.length >= 3 && hasAnyWord(fullText, [alias]));
    if (matchedAlias) {
      identityBonus += 42;
      convergentes.push(`Vulgo/alcunha "${matchedAlias}" citado diretamente no fato`);
    }

    const nameParts = normalizeText(s.nome_completo)
      .split(/\s+/)
      .filter((p) => p.length >= 4 && !['SILVA', 'SANTOS', 'OLIVEIRA', 'SOUZA', 'PEREIRA', 'COSTA', 'RODRIGUES', 'ALMEIDA', 'FERREIRA', 'ALVES', 'LIMA', 'GOMES', 'RIBEIRO', 'MARTINS'].includes(p));
    const matchedNameParts = nameParts.filter((p) => hasAnyWord(fullText, [p]));
    if (matchedNameParts.length >= 2) {
      identityBonus += 45;
      convergentes.push(`Nome compatível diretamente citado (${matchedNameParts.join(' ')})`);
    } else if (matchedNameParts.length === 1 && !matchedAlias) {
      identityBonus += 18;
      convergentes.push(`Prenome/sobrenome citado no relato (${matchedNameParts[0]})`);
    }

    // Axis B: Físico & Biotipo (0–100 subscore)
    let fisicoPoints = 0;
    let fisicoChecks = 0;
    let fisicoPenalties = 0;

    if (targetSkin) {
      fisicoChecks++;
      const sSkin = canonicalSkinTone(fis?.cor_pele || '');
      if (sSkin === targetSkin) {
        fisicoPoints += 35;
        convergentes.push(`Cor de pele compatível (${fis?.cor_pele || peleLabel})`);
      } else if (
        (targetSkin === 'NEGRA' && sSkin === 'PARDA') ||
        (targetSkin === 'PARDA' && sSkin === 'NEGRA')
      ) {
        // Adjacent tone in eyewitness reports — slight partial credit, small note
        fisicoPoints += 12;
        divergentes.push(`Tonalidade próxima: relato indica ${peleLabel}, cadastro consta ${fis?.cor_pele}`);
      } else if (sSkin) {
        fisicoPenalties += 18;
        divergentes.push(`Cor de pele divergente: relato indica ${peleLabel}, cadastro consta ${fis?.cor_pele}`);
      }
    }

    if (targetComplexion) {
      fisicoChecks++;
      const sComp = canonicalComplexion(fis?.compleicao || '');
      if (sComp === targetComplexion) {
        fisicoPoints += 30;
        convergentes.push(`Compleição física compatível (${fis?.compleicao})`);
      } else if (sComp) {
        const incompatiblePair =
          (targetComplexion === 'DELGADA' && sComp === 'ROBUSTA') ||
          (targetComplexion === 'ROBUSTA' && sComp === 'DELGADA');
        fisicoPenalties += incompatiblePair ? 20 : 10;
        divergentes.push(`Compleição divergente: relato indica ${compleicaoLabel}, ficha registra ${fis?.compleicao}`);
      }
    }

    if (targetHeight.exact || targetHeight.range) {
      fisicoChecks++;
      const sAlt = fis?.altura_estimada ? Number(fis.altura_estimada) : 0;
      if (sAlt > 1.2) {
        if (targetHeight.exact) {
          const diffCm = Math.round(Math.abs(sAlt - targetHeight.exact) * 100);
          if (diffCm <= 4) {
            fisicoPoints += 35;
            convergentes.push(`Estatura praticamente exata (${sAlt.toFixed(2)}m vs ${targetHeight.exact.toFixed(2)}m, Δ ${diffCm}cm)`);
          } else if (diffCm <= 8) {
            fisicoPoints += 22;
            convergentes.push(`Estatura dentro da margem testemunhal (${sAlt.toFixed(2)}m vs ${targetHeight.exact.toFixed(2)}m)`);
          } else if (diffCm >= 13) {
            fisicoPenalties += 20;
            divergentes.push(`Estatura divergente em ${diffCm}cm (${sAlt.toFixed(2)}m no cadastro vs ${targetHeight.exact.toFixed(2)}m)`);
          } else {
            divergentes.push(`Pequena diferença de estatura (${sAlt.toFixed(2)}m vs ${targetHeight.exact.toFixed(2)}m)`);
          }
        } else if (targetHeight.range) {
          const inRange =
            (targetHeight.range === 'BAIXO' && sAlt < 1.69) ||
            (targetHeight.range === 'MEDIO' && sAlt >= 1.67 && sAlt <= 1.79) ||
            (targetHeight.range === 'ALTO' && sAlt > 1.77);
          if (inRange) {
            fisicoPoints += 30;
            convergentes.push(`Faixa de estatura compatível (${sAlt.toFixed(2)}m — ${alturaLabel})`);
          } else {
            fisicoPenalties += 15;
            divergentes.push(`Estatura fora da faixa informada (${sAlt.toFixed(2)}m vs ${alturaLabel})`);
          }
        }
      }
    }

    const fisicoSubscore = fisicoChecks > 0
      ? clamp((fisicoPoints / (fisicoChecks * 33)) * 100 - fisicoPenalties)
      : 0;

    // Axis C: Tatuagens, Cicatrizes & Sinais Particulares (0–100 subscore)
    let markPoints = 0;
    let markMaxPossible = 0;
    let markPenalties = 0;

    if (targetTattooMotifs.length > 0 || targetTattooZones.length > 0 || targetTattooFreeTokens.length > 0) {
      const suspectHasTattoo = Boolean(
        fis?.tatuagens_detalhes &&
          !['NENHUMA', 'NAO POSSUI', 'NAO INFORMADA', 'SEM TATUAGEM', 'N/A', '-'].includes(normalizeText(fis.tatuagens_detalhes))
      ) || (s.galeria_fotos || []).some((g) => normalizeText(g.tipo || '').includes('TATUAGEM'));

      const suspectMotifs = extractMatchingGroups(suspectTattooCorpus, TATTOO_MOTIFS);
      const suspectZones = extractMatchingGroups(suspectTattooCorpus, BODY_ZONES);

      const matchedMotifs = targetTattooMotifs.filter((m) => suspectMotifs.includes(m));
      const matchedZones = targetTattooZones.filter((z) => suspectZones.includes(z));
      const matchedFreeTokens = targetTattooFreeTokens.filter(
        (tok) => tok.length >= 4 && suspectTattooCorpus.includes(tok)
      );

      if (targetTattooMotifs.length > 0) markMaxPossible += 45;
      if (targetTattooZones.length > 0) markMaxPossible += 35;
      if (targetTattooMotifs.length === 0 && targetTattooZones.length === 0 && targetTattooFreeTokens.length > 0) {
        markMaxPossible += 45;
      }

      if (matchedMotifs.length > 0 && matchedZones.length > 0) {
        markPoints += 80;
        convergentes.push(
          `Tatuagem de alta precisão: desenho (${matchedMotifs.join(', ')}) + zona anatômica (${matchedZones.join(', ')})`
        );
      } else if (matchedMotifs.length > 0) {
        markPoints += 48;
        convergentes.push(`Desenho de tatuagem compatível: ${matchedMotifs.join(', ')}`);
      } else if (matchedZones.length > 0) {
        markPoints += 36;
        convergentes.push(`Tatuagem na mesma região anatômica: ${matchedZones.join(', ')}`);
      } else if (matchedFreeTokens.length > 0) {
        markPoints += Math.min(45, 22 + matchedFreeTokens.length * 12);
        convergentes.push(`Termo de tatuagem compatível na ficha/galeria: ${matchedFreeTokens.slice(0, 3).join(', ')}`);
      } else if (!suspectHasTattoo) {
        markPenalties += 20;
        divergentes.push(`Relato descreve tatuagem (${combinedTattooText || 'visível'}), mas ficha não registra tatuagens`);
      } else {
        markPenalties += 10;
        divergentes.push(`Tatuagens cadastradas (${fis?.tatuagens_detalhes?.slice(0, 60)}) diferem da descrição informada`);
      }
    }

    if (targetScarTypes.length > 0 || targetScarFreeTokens.length > 0) {
      markMaxPossible += 35;
      const suspectScarTypes = extractMatchingGroups(suspectScarCorpus, SCAR_TYPES);
      const matchedScarTypes = targetScarTypes.filter((st) => suspectScarTypes.includes(st));
      const matchedScarTokens = targetScarFreeTokens.filter(
        (tok) => tok.length >= 4 && suspectScarCorpus.includes(tok)
      );

      if (matchedScarTypes.length > 0) {
        markPoints += 38;
        convergentes.push(`Cicatriz compatível: ${matchedScarTypes.join(', ')}`);
      } else if (matchedScarTokens.length > 0) {
        markPoints += 28;
        convergentes.push(`Marca/cicatriz compatível na ficha: ${matchedScarTokens.slice(0, 3).join(', ')}`);
      } else {
        markPenalties += 10;
        divergentes.push(`Cicatriz descrita (${combinedScarText.slice(0, 50)}) não consta na ficha`);
      }
    }

    if (targetSignGroups.length > 0 || targetSignsFreeTokens.length > 0) {
      markMaxPossible += 35;
      const suspectSignGroups = extractMatchingGroups(suspectSignsCorpus, PARTICULAR_SIGN_GROUPS);
      const matchedSigns = targetSignGroups.filter((sg) => suspectSignGroups.includes(sg));
      const matchedSignTokens = targetSignsFreeTokens.filter(
        (tok) => tok.length >= 4 && suspectSignsCorpus.includes(tok)
      );

      if (matchedSigns.length > 0) {
        markPoints += 40;
        convergentes.push(`Sinal particular compatível: ${matchedSigns.join(', ')}`);
      } else if (matchedSignTokens.length > 0) {
        markPoints += 28;
        convergentes.push(`Sinal particular localizado na ficha: ${matchedSignTokens.slice(0, 3).join(', ')}`);
      } else if (filters?.sinais_particulares) {
        markPenalties += 10;
        divergentes.push(`Sinal particular "${filters.sinais_particulares}" não consta no prontuário`);
      }
    }

    const marksSubscore = markMaxPossible > 0
      ? clamp((markPoints / markMaxPossible) * 100 - markPenalties)
      : 0;

    // Axis D: Território, Logradouro, Rota de Fuga & Raio Geográfico (0–100 subscore)
    let territorioPoints = 0;
    const suspectBairros = s.enderecos.map((e) => normalizeText(e.bairro));
    const suspectStreets = s.enderecos.map((e) => normalizeText(e.logradouro));

    if (targetBairroNorm) {
      const bairroMatch = s.enderecos.find(
        (e) =>
          normalizeText(e.bairro).includes(targetBairroNorm) ||
          targetBairroNorm.includes(normalizeText(e.bairro))
      );
      if (bairroMatch) {
        territorioPoints += 45;
        convergentes.push(`Área de atuação no mesmo bairro (${bairroMatch.bairro} — ${bairroMatch.tipo_endereco})`);
      }
    }

    if (targetLogradouroTokens.length > 0) {
      const streetHit = s.enderecos.find((e) => {
        const eNorm = normalizeText(e.logradouro);
        return targetLogradouroTokens.some((tok) => tok.length >= 4 && eNorm.includes(tok));
      });
      if (streetHit) {
        territorioPoints += 35;
        convergentes.push(`Logradouro/via recorrente: ${streetHit.logradouro}`);
      }
    }

    if (targetFugaTokens.length > 0) {
      const fugaHit = s.enderecos.find((e) => {
        const addrNorm = normalizeText(`${e.logradouro} ${e.bairro}`);
        return targetFugaTokens.some((tok) => tok.length >= 4 && addrNorm.includes(tok));
      });
      if (fugaHit) {
        territorioPoints += 30;
        convergentes.push(`Rota de fuga converge para endereço do alvo (${fugaHit.logradouro || fugaHit.bairro})`);
      }
    }

    // Also match any suspect bairro mentioned directly in narrative even if primary bairro differed
    if (territorioPoints === 0) {
      const narrativeBairroHit = s.enderecos.find(
        (e) => normalizeText(e.bairro).length >= 4 && fullText.includes(normalizeText(e.bairro))
      );
      if (narrativeBairroHit) {
        territorioPoints += 35;
        convergentes.push(`Bairro "${narrativeBairroHit.bairro}" citado no relato consta nos endereços do alvo`);
      }
    }

    // Proximity via coordinates (Haversine)
    if (coords && s.enderecos.length > 0) {
      let minDistKm = Infinity;
      for (const e of s.enderecos) {
        if (e.geom_ponto?.lat && e.geom_ponto?.lng) {
          const dLat = ((e.geom_ponto.lat - coords.lat) * Math.PI) / 180;
          const dLng = ((e.geom_ponto.lng - coords.lng) * Math.PI) / 180;
          const a =
            Math.sin(dLat / 2) ** 2 +
            Math.cos((coords.lat * Math.PI) / 180) *
              Math.cos((e.geom_ponto.lat * Math.PI) / 180) *
              Math.sin(dLng / 2) ** 2;
          const dKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
          if (dKm < minDistKm) minDistKm = dKm;
        }
      }
      if (minDistKm <= 1.2) {
        territorioPoints += 35;
        convergentes.push(`Proximidade geográfica imediata (${minDistKm.toFixed(1)} km do local do fato)`);
      } else if (minDistKm <= 3.0) {
        territorioPoints += 20;
        convergentes.push(`Atuação dentro do perímetro tático (${minDistKm.toFixed(1)} km)`);
      }
    }

    // Check if none of the suspect addresses match a strictly specified bairro
    if (filters?.bairro && territorioPoints === 0 && suspectBairros.length > 0) {
      divergentes.push(`Bairro filtrado (${filters.bairro}) não consta nos endereços cadastrados (${s.enderecos.map((e) => e.bairro).slice(0, 2).join(', ')})`);
    }

    const territorioSubscore = clamp(territorioPoints);

    // Axis E: Modus Operandi, Armas, Veículos & Reincidência (0–100 subscore)
    let moPoints = 0;
    const suspectOccText = normalizeText(
      s.ocorrencias
        .map((o) => `${o.tipificacao_penal} ${o.modus_operandi} ${o.armas_utilizadas} ${o.veiculo_utilizado} ${o.descricao_fato}`)
        .join(' ')
    );

    // Same crime type / tipificação
    const crimeTypePairs: Array<[string, string[]]> = [
      ['Homicídio', ['HOMICIDIO', '121', 'DISPARO', 'EXECUCAO']],
      ['Roubo', ['ROUBO', '157', 'ASSALTO', 'CARGA']],
      ['Tráfico', ['TRAFICO', 'ENTORPECENTE', 'DROGA', '33']],
      ['Furto', ['FURTO', '155', 'ARROMBAMENTO']],
      ['Porte de Arma', ['ARMA', 'PORTE', '10.826', 'PISTOLA', 'REVOLVER']],
      ['Receptação/Veículo', ['RECEPTACAO', 'ADULTERADO', 'CLONADO']],
    ];
    for (const [label, pats] of crimeTypePairs) {
      if (hasAnyWord(normalizeText(tipificacao), pats) && hasAnyWord(suspectOccText, pats)) {
        moPoints += 34;
        convergentes.push(`Reincidência na mesma natureza penal (${label})`);
        break;
      }
    }

    // Vehicles
    if (targetVehicleTokens.length > 0) {
      const matchedVeh = targetVehicleTokens.filter(
        (tok) => tok.length >= 3 && suspectOccText.includes(tok)
      );
      if (matchedVeh.length > 0) {
        moPoints += Math.min(35, 18 + matchedVeh.length * 10);
        convergentes.push(`Histórico com veículo compatível (${matchedVeh.slice(0, 3).join(', ')})`);
      }
    }

    // Weapons
    if (targetWeaponTokens.length > 0) {
      const matchedWeap = targetWeaponTokens.filter(
        (tok) => tok.length >= 3 && suspectOccText.includes(tok)
      );
      if (matchedWeap.length > 0) {
        moPoints += Math.min(30, 15 + matchedWeap.length * 8);
        convergentes.push(`Emprego recorrente de armamento compatível (${matchedWeap.slice(0, 3).join(', ')})`);
      }
    }

    // Comparsas / Facção / Mandado
    let faccaoPoints = 0;
    const suspectFacNorm = normalizeText(s.gangue_faccao || '');
    if (targetFaccao) {
      if (suspectFacNorm && (suspectFacNorm.includes(targetFaccao) || targetFaccao.includes(suspectFacNorm))) {
        faccaoPoints += 75;
        convergentes.push(`Vínculo confirmado com facção/gangue filtrada (${s.gangue_faccao})`);
      } else {
        divergentes.push(`Facção cadastrada (${s.gangue_faccao || 'Sem facção'}) diverge do filtro "${filters?.faccao}"`);
      }
    } else if (suspectFacNorm && suspectFacNorm.length >= 3 && fullText.includes(suspectFacNorm)) {
      faccaoPoints += 65;
      convergentes.push(`Facção "${s.gangue_faccao}" citada no relato`);
    }

    // Check if any known accomplice's vulgo is mentioned in narrative
    for (const comp of s.comparsas || []) {
      const compAliases = splitAliases(comp.comparsa?.vulgo);
      const hitComp = compAliases.find((al) => al.length >= 3 && hasAnyWord(fullText, [al]));
      if (hitComp) {
        faccaoPoints += 45;
        convergentes.push(`Comparsa vinculado ("${hitComp}") citado na narrativa do fato`);
        break;
      }
    }

    if (hasAnyWord(fullText, ['GUERRA DE FACCOES', 'FACCAO', 'GANGUE', 'BONDE', 'COMANDO']) && suspectFacNorm && suspectFacNorm !== 'SEM FACCAO') {
      faccaoPoints += 25;
      convergentes.push(`Integrante de organização/gangue ativa (${s.gangue_faccao})`);
    }

    const moSubscore = clamp(moPoints);
    const faccaoSubscore = clamp(faccaoPoints);

    // Weighted overall score — dynamic weights based on which evidence dimensions exist in the query
    let weightedSum = identityBonus;
    let totalWeight = 0;

    if (hasAnyMarkCriteria) {
      weightedSum += marksSubscore * 0.34;
      totalWeight += 0.34;
    }
    if (hasAnyPhysicalCriteria) {
      weightedSum += fisicoSubscore * 0.24;
      totalWeight += 0.24;
    }
    if (targetBairroNorm || targetLogradouroTokens.length > 0 || targetFugaTokens.length > 0 || coords) {
      weightedSum += territorioSubscore * 0.22;
      totalWeight += 0.22;
    }
    if (moSubscore > 0 || safeNarrative.trim().length > 15 || filters?.veiculo || filters?.armas) {
      weightedSum += moSubscore * 0.14;
      totalWeight += 0.14;
    }
    if (targetFaccao || faccaoSubscore > 0) {
      weightedSum += faccaoSubscore * 0.16;
      totalWeight += 0.16;
    }

    let finalScore = 0;
    if (totalWeight > 0) {
      const normalizedAxisScore = (weightedSum - identityBonus) / totalWeight;
      finalScore = clamp(normalizedAxisScore + identityBonus * 0.7, 0, 98);
    } else if (identityBonus > 0) {
      finalScore = clamp(45 + identityBonus, 0, 98);
    }

    // Apply strict penalty if contradictions outweigh convergences
    if (divergentes.length > 0 && convergentes.length === 0) {
      finalScore = Math.min(finalScore, 15);
    } else if (divergentes.length >= 2 && finalScore > 65 && identityBonus === 0) {
      finalScore = Math.max(25, finalScore - divergentes.length * 8);
    }

    // Small operational priority tie-breaker for active warrant ONLY if there is real convergence
    if (s.status_mandado_prisao && convergentes.length > 0) {
      finalScore = clamp(finalScore + 3, 0, 99);
      convergentes.push('Mandado de prisão ativo no sistema');
    }

    const subscores: SubscoresCaracteristicos = {
      fisico_biotipo: fisicoSubscore,
      tatuagens_cicatrizes: marksSubscore,
      territorio_rota: territorioSubscore,
      modus_operandi_reincidencia: moSubscore,
      vinculos_faccao: faccaoSubscore,
    };

    const nivel_compatibilidade: 'ALTA' | 'MEDIA' | 'BAIXA' =
      finalScore >= 72 ? 'ALTA' : finalScore >= 45 ? 'MEDIA' : 'BAIXA';

    const situacaoAtual = (s.situacao_atual || (s.status_mandado_prisao ? 'FORAGIDO' : 'EM_LIBERDADE')).toUpperCase();
    const situacaoWarning =
      situacaoAtual === 'PRESO'
        ? ' [ATENÇÃO: CONSTAVA PRESO — VERIFICAR ALVARÁ/SAÍDA TEMPORÁRIA]'
        : situacaoAtual === 'MORTO'
        ? ' [ATENÇÃO: ÓBITO REGISTRADO — DESCARTAR AUTORIA DIRETA]'
        : '';

    const justificativa =
      convergentes.length > 0
        ? `Compatibilidade ${nivel_compatibilidade} (${finalScore}%) sustentada por ${convergentes.length} ponto(s) convergente(s): ${convergentes.slice(0, 3).join('; ')}.${divergentes.length > 0 ? ` Divergências anotadas: ${divergentes.slice(0, 2).join('; ')}.` : ''}${situacaoWarning}`
        : `Baixa aderência aos descritores informados.${situacaoWarning}`;

    const recomendacao =
      situacaoAtual === 'MORTO'
        ? 'Alvo consta com óbito registrado; avaliar vínculo com antigos comparsas/facção.'
        : finalScore >= 75
        ? `${s.status_mandado_prisao ? 'MANDADO DE PRISÃO ATIVO — PRIORIDADE MÁXIMA! ' : ''}Apresentar álbum fotográfico (incluindo fotos de tatuagens/marcas) à vítima/testemunha e direcionar patrulhamento a ${s.enderecos[0]?.bairro || bairro}.`
        : finalScore >= 45
        ? `Realizar checagem secundária com equipe de inteligência do 35º BPM, conferindo câmeras e vínculos em ${s.enderecos[0]?.bairro || bairro}.`
        : `Manter apenas como referência secundária; aguardar novos elementos do B.O. ou imagem para biometria facial.`;

    return {
      infrator_id: s.id,
      nome_completo: s.nome_completo,
      vulgo: s.vulgo,
      score_compatibilidade: finalScore,
      nivel_compatibilidade,
      subscores_caracteristicos: subscores,
      fatores_convergentes: convergentes,
      fatores_divergentes: divergentes,
      justificativa_analitica: justificativa,
      recomendacao_operacional: recomendacao,
      suspect_details: s,
      _hasEvidence: convergentes.length > 0,
    };
  });

  // Sort by score descending, keeping candidates with meaningful convergence
  scoredSuspects.sort((a, b) => b.score_compatibilidade - a.score_compatibilidade);

  const filteredMatches = scoredSuspects
    .filter((item) => item._hasEvidence && item.score_compatibilidade >= 22)
    .slice(0, 8)
    .map(({ _hasEvidence, ...rest }) => rest);

  // 6. Cross-reference synced Google Sheets Highlight Records (Registros de Destaque)
  const registrosCorrelatos: RegistroDestaqueCorrelato[] = [];
  if (registrosDestaque && registrosDestaque.length > 0) {
    const topSuspectNames = filteredMatches.slice(0, 4).flatMap((m) => [
      normalizeText(m.nome_completo),
      ...splitAliases(m.vulgo),
    ]);

    const scoredHighlights = registrosDestaque
      .map((r) => {
        let hitScore = 0;
        const motivos: string[] = [];
        const rBairro = normalizeText(r.bairro || '');
        const rLog = normalizeText(r.logradouro || '');
        const rEnvolvidos = normalizeText(`${r.envolvidos_raw || ''} ${(r.envolvidos_nomes || []).join(' ')}`);
        const rNat = normalizeText(`${r.natureza_original || ''} ${r.categoria || ''} ${r.resumo_fato || ''}`);

        if (targetBairroNorm && rBairro && (rBairro.includes(targetBairroNorm) || targetBairroNorm.includes(rBairro))) {
          hitScore += 35;
          motivos.push(`Mesmo bairro (${r.bairro})`);
        }
        if (targetLogradouroTokens.length > 0 && targetLogradouroTokens.some((t) => t.length >= 4 && rLog.includes(t))) {
          hitScore += 30;
          motivos.push(`Logradouro correlato (${r.logradouro})`);
        }
        const matchedTarget = topSuspectNames.find((n) => n.length >= 4 && rEnvolvidos.includes(n));
        if (matchedTarget) {
          hitScore += 50;
          motivos.push(`Envolvido citado ("${matchedTarget}")`);
        }
        if (
          (tipificacao.includes('Homicídio') && rNat.includes('HOMICIDIO')) ||
          (tipificacao.includes('Roubo') && rNat.includes('ROUBO')) ||
          (tipificacao.includes('Tráfico') && rNat.includes('TRAFICO')) ||
          (tipificacao.includes('Furto') && rNat.includes('FURTO')) ||
          (tipificacao.includes('Arma') && rNat.includes('ARMA'))
        ) {
          hitScore += 20;
          motivos.push(`Mesma natureza (${r.categoria})`);
        }

        return { r, hitScore, motivos };
      })
      .filter((x) => x.hitScore >= 40)
      .sort((a, b) => b.hitScore - a.hitScore)
      .slice(0, 6);

    for (const item of scoredHighlights) {
      registrosCorrelatos.push({
        id: item.r.id,
        numero_bo: item.r.numero_bo,
        data_fato: item.r.data_fato,
        categoria: item.r.categoria,
        natureza_original: item.r.natureza_original,
        bairro: item.r.bairro,
        logradouro: item.r.logradouro,
        envolvidos_raw: item.r.envolvidos_raw,
        motivo_correlacao: item.motivos.join(' • '),
      });
    }
  }

  // 7. Alerta de Reincidência no Perímetro
  const topScore = filteredMatches[0]?.score_compatibilidade || 0;
  const nivelAlerta: 'ALTO' | 'MEDIO' | 'BAIXO' =
    topScore >= 75 || registrosCorrelatos.length >= 3
      ? 'ALTO'
      : topScore >= 45 || registrosCorrelatos.length >= 1
      ? 'MEDIO'
      : 'BAIXO';

  const observacaoAlerta =
    filteredMatches.length > 0
      ? `Foram identificados ${filteredMatches.length} alvo(s) compatível(is) no banco do 35º BPM (maior score: ${topScore}% — ${filteredMatches[0].nome_completo} / "${filteredMatches[0].vulgo}")${registrosCorrelatos.length > 0 ? ` e ${registrosCorrelatos.length} ocorrência(s) correlata(s) nos Registros de Destaque` : ''}.`
      : 'Nenhum infrator atingiu compatibilidade relevante com os descritores fornecidos. Amplie os filtros ou anexe uma foto para análise multimodal.';

  return {
    ocorrencia_processada: {
      municipio,
      bairro,
      logradouro: logradouro || undefined,
      tipificacao,
      modus_operandi_resumo:
        safeNarrative.trim().slice(0, 260) ||
        `Triagem direcionada por filtros táticos (${filterSummaryParts.join(' | ')})`,
      caracteristicas_declaradas: {
        pele: peleLabel,
        altura: alturaLabel || undefined,
        compleicao: compleicaoLabel !== 'Não declarada' ? compleicaoLabel : undefined,
        vestimentas,
        tatuagens: combinedTattooText || (targetTattooMotifs.length > 0 ? targetTattooMotifs.join(', ') : undefined),
        cicatrizes: combinedScarText || (targetScarTypes.length > 0 ? targetScarTypes.join(', ') : undefined),
        sinais_particulares:
          filters?.sinais_particulares ||
          (targetSignGroups.length > 0 ? targetSignGroups.join(', ') : 'Nenhum especificado'),
        armas_veiculos: armasVeiculosSummary,
        rota_fuga: rotaFuga || 'Não informada',
        desafetos_comparsas: filters?.faccao || undefined,
      },
    },
    cruzamento_suspeitos: filteredMatches,
    alerta_reincidencia_perimetro: {
      nivel_alerta: nivelAlerta,
      observacao: observacaoAlerta,
    },
    registros_destaque_correlatos: registrosCorrelatos.length > 0 ? registrosCorrelatos : undefined,
    motor_utilizado: 'MOTOR_HEURISTICO_LOCAL',
  };
}
