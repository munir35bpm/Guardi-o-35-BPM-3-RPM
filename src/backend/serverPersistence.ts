import fs from 'fs';
import path from 'path';
import { db } from './db.js';
import seedSnapshot from './seedSnapshot.json';
import seedRegistrosDestaque from './seedRegistrosDestaque.json';
import {
  fetchInfratores,
  fetchEnderecos,
  fetchOcorrencias,
  fetchGangAreas,
  fetchVinculos,
  fetchInfratorOcorrencias,
  saveGangAreasBatch,
  fetchOrcrimOrganogramas,
  saveOrcrimOrganograma,
} from '../services/firestoreService.js';
import { DEFAULT_GANG_AREAS_35BPM } from '../utils/kmlGeoJsonParser.js';
import {
  Infrator,
  EnderecoAtuacao,
  OcorrenciaCriminal,
  GangAreaZone,
  InfratorOcorrencia,
  VinculoComparsa,
  CaracteristicasFisicas,
  OrcrimData,
} from '../types.js';

const DATA_DIR = path.join(process.cwd(), 'data');
const CACHE_FILE = path.join(DATA_DIR, 'db-persistence.json');

let hasInitialSyncRun = false;
let isSyncingFirestore = false;

function ensureDataDir(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch (e) {
    console.warn('Não foi possível criar diretório data:', e);
  }
}

function hydrateDbFromPayload(data: any, sourceLabel: string): boolean {
  if (!data || !Array.isArray(data.infratores)) return false;
  db.infratores = data.infratores;
  db.caracteristicas_fisicas = Array.isArray(data.caracteristicas_fisicas) ? data.caracteristicas_fisicas : [];
  db.enderecos_atuacao = Array.isArray(data.enderecos_atuacao) ? data.enderecos_atuacao : [];
  db.ocorrencias_criminais = Array.isArray(data.ocorrencias_criminais) ? data.ocorrencias_criminais : [];
  db.infrator_ocorrencia = Array.isArray(data.infrator_ocorrencia) ? data.infrator_ocorrencia : [];
  db.vinculos_comparsas = Array.isArray(data.vinculos_comparsas) ? data.vinculos_comparsas : [];
  if (Array.isArray(data.gang_areas) && data.gang_areas.length > 0) {
    db.gang_areas = data.gang_areas;
  } else if (db.gang_areas.length === 0) {
    db.gang_areas = [...DEFAULT_GANG_AREAS_35BPM];
  }
  if (Array.isArray(data.orcrim_organogramas) && data.orcrim_organogramas.length > 0) {
    db.orcrim_organogramas = data.orcrim_organogramas;
  }
  console.log(
    `💾 Banco carregado (${sourceLabel}): ${db.infratores.length} infratores, ${db.ocorrencias_criminais.length} ocorrências, ${db.orcrim_organogramas.length} ORCRIMs.`
  );
  return true;
}

/**
 * Persists current in-memory database to disk JSON file.
 * Protects against accidentally overwriting a populated disk cache with an empty array during boot.
 */
export function saveDatabaseToDiskCache(allowEmptyOverwrite = false): void {
  try {
    ensureDataDir();
    if (!allowEmptyOverwrite && db.infratores.length === 0 && fs.existsSync(CACHE_FILE)) {
      try {
        const existing = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
        if (Array.isArray(existing?.infratores) && existing.infratores.length > 0) {
          console.warn('⚠️ Ignorando gravação vazia em db-persistence.json para preservar infratores existentes.');
          return;
        }
      } catch {
        // ignore parse errors on corrupt file
      }
    }

    const payload = {
      timestamp: new Date().toISOString(),
      infratores: db.infratores,
      caracteristicas_fisicas: db.caracteristicas_fisicas,
      enderecos_atuacao: db.enderecos_atuacao,
      ocorrencias_criminais: db.ocorrencias_criminais,
      infrator_ocorrencia: db.infrator_ocorrencia,
      vinculos_comparsas: db.vinculos_comparsas,
      gang_areas: db.gang_areas,
      orcrim_organogramas: db.orcrim_organogramas,
    };
    fs.writeFileSync(CACHE_FILE, JSON.stringify(payload, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Erro ao salvar cache de banco no disco:', err);
  }
}

/**
 * Loads database from disk JSON file if available; otherwise falls back to the bundled seed snapshot
 * so fresh/ephemeral containers (e.g. Cloud Run Shared URL) always start populated.
 */
export function loadDatabaseFromDiskCache(): boolean {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const raw = fs.readFileSync(CACHE_FILE, 'utf-8');
      const data = JSON.parse(raw);
      if (Array.isArray(data?.infratores) && data.infratores.length > 0) {
        return hydrateDbFromPayload(data, 'cache em disco');
      }
    }
  } catch (err) {
    console.warn('Erro ao ler cache de banco no disco:', err);
  }

  // Fallback to bundled snapshot when disk cache is absent or empty
  const snapshotData: any = seedSnapshot;
  if (snapshotData && Array.isArray(snapshotData.infratores) && snapshotData.infratores.length > 0) {
    const loaded = hydrateDbFromPayload(snapshotData, 'snapshot embarcado 35º BPM');
    if (loaded) {
      saveDatabaseToDiskCache();
      return true;
    }
  }

  if (db.gang_areas.length === 0) {
    db.gang_areas = [...DEFAULT_GANG_AREAS_35BPM];
  }
  return false;
}

/**
 * Synchronizes server database with Firestore (when available) without ever wiping
 * disk/snapshot records if Firestore is disabled or unreachable.
 */
export async function syncServerWithFirestore(): Promise<void> {
  if (db.infratores.length === 0) {
    loadDatabaseFromDiskCache();
  }

  if (isSyncingFirestore) return;
  isSyncingFirestore = true;

  try {
    console.log('🔄 Sincronizando servidor com Firestore (em segundo plano)...');
    const withTimeout = <T>(p: Promise<T>, fallback: T, ms = 3000): Promise<T> =>
      Promise.race([
        p.catch(() => fallback),
        new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
      ]);

    const [
      firestoreInfratores,
      firestoreEnderecos,
      firestoreOcorrencias,
      firestoreGangAreas,
      firestoreInfratorOcorrencias,
      firestoreVinculos,
      firestoreOrcrim,
    ] = await Promise.all([
      withTimeout(fetchInfratores(), [] as Infrator[]),
      withTimeout(fetchEnderecos(), [] as EnderecoAtuacao[]),
      withTimeout(fetchOcorrencias(), [] as OcorrenciaCriminal[]),
      withTimeout(fetchGangAreas(), [] as GangAreaZone[]),
      withTimeout(fetchInfratorOcorrencias(), [] as InfratorOcorrencia[]),
      withTimeout(fetchVinculos(), [] as VinculoComparsa[]),
      withTimeout(fetchOrcrimOrganogramas(), [] as OrcrimData[]),
    ]);

    let updatedFromCloud = false;

    if (firestoreInfratores.length > 0) {
      db.infratores = firestoreInfratores;
      const fisicasList: CaracteristicasFisicas[] = [];
      for (const inf of firestoreInfratores) {
        if ((inf as any).fisicas) {
          fisicasList.push((inf as any).fisicas);
        }
      }
      if (fisicasList.length > 0) {
        db.caracteristicas_fisicas = fisicasList;
      }
      updatedFromCloud = true;
      console.log(`✅ ${firestoreInfratores.length} infratores carregados do Firestore.`);
    }

    if (firestoreEnderecos.length > 0) {
      db.enderecos_atuacao = firestoreEnderecos;
      updatedFromCloud = true;
    }

    if (firestoreOcorrencias.length > 0) {
      db.ocorrencias_criminais = firestoreOcorrencias;
      updatedFromCloud = true;
    }

    if (firestoreInfratorOcorrencias.length > 0) {
      db.infrator_ocorrencia = firestoreInfratorOcorrencias;
      updatedFromCloud = true;
    }

    if (firestoreVinculos.length > 0) {
      db.vinculos_comparsas = firestoreVinculos;
      updatedFromCloud = true;
    }

    if (firestoreGangAreas.length > 0) {
      db.gang_areas = firestoreGangAreas;
      updatedFromCloud = true;
    } else if (db.gang_areas.length === 0) {
      db.gang_areas = [...DEFAULT_GANG_AREAS_35BPM];
      saveGangAreasBatch(DEFAULT_GANG_AREAS_35BPM, true).catch(() => null);
    }

    if (firestoreOrcrim.length > 0) {
      const mergedMap = new Map<string, OrcrimData>();
      for (const item of db.orcrim_organogramas) {
        const key = item.id || item.gangue_info?.nome_gangue;
        if (key) mergedMap.set(key, item);
      }
      for (const item of firestoreOrcrim) {
        const key = item.id || item.gangue_info?.nome_gangue;
        if (key) mergedMap.set(key, item);
      }
      db.orcrim_organogramas = Array.from(mergedMap.values());
      updatedFromCloud = true;
    } else if (db.orcrim_organogramas.length > 0) {
      for (const item of db.orcrim_organogramas) {
        saveOrcrimOrganograma(item).catch(() => null);
      }
    }

    if (updatedFromCloud) {
      saveDatabaseToDiskCache();
    }
    hasInitialSyncRun = true;
  } catch (err) {
    console.warn('Firestore indisponível na sincronização em segundo plano (usando base local persistida):', err);
    if (db.gang_areas.length === 0) {
      db.gang_areas = [...DEFAULT_GANG_AREAS_35BPM];
    }
    hasInitialSyncRun = true;
  } finally {
    isSyncingFirestore = false;
  }
}

/**
 * Ensures database is immediately hydrated in memory (instantaneous, non-blocking).
 */
export async function ensureServerDataLoaded(): Promise<void> {
  if (db.infratores.length === 0) {
    loadDatabaseFromDiskCache();
  }
  if (!hasInitialSyncRun && !isSyncingFirestore) {
    // Trigger background Firestore sync without blocking API responses
    syncServerWithFirestore().catch(() => null);
  }
}

// ==========================================
// REGISTROS DE DESTAQUE & SHEETS CONFIG DISK CACHE
// ==========================================

const DESTAQUES_FILE = path.join(DATA_DIR, 'registros-destaque.json');
const SHEETS_CONFIG_FILE = path.join(DATA_DIR, 'sheets-config.json');

export function loadRegistrosDestaqueFromDisk(): any[] {
  try {
    if (fs.existsSync(DESTAQUES_FILE)) {
      const raw = fs.readFileSync(DESTAQUES_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch (err) {
    console.warn('Erro ao ler registros-destaque do disco:', err);
  }
  const bundled: any = seedRegistrosDestaque;
  if (Array.isArray(bundled) && bundled.length > 0) {
    return bundled;
  }
  return [];
}

export function saveRegistrosDestaqueToDisk(records: any[]): void {
  try {
    ensureDataDir();
    fs.writeFileSync(DESTAQUES_FILE, JSON.stringify(records, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Erro ao salvar registros-destaque no disco:', err);
  }
}

export function loadSheetsConfigFromDisk(): any | null {
  try {
    if (fs.existsSync(SHEETS_CONFIG_FILE)) {
      const raw = fs.readFileSync(SHEETS_CONFIG_FILE, 'utf-8');
      return JSON.parse(raw);
    }
  } catch (err) {
    console.warn('Erro ao ler sheets-config do disco:', err);
  }
  return null;
}

export function saveSheetsConfigToDisk(config: any): void {
  try {
    ensureDataDir();
    fs.writeFileSync(SHEETS_CONFIG_FILE, JSON.stringify(config, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Erro ao salvar sheets-config no disco:', err);
  }
}
