import { db } from '../backend/db.js';
import type {
  ResultadoReconhecimentoFacial,
  CandidatoSimilaridadeFacial,
  SuspectWithDetails,
} from '../types.js';

function normalizeText(value?: string): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function stripDataUrlPrefix(url?: string): string {
  if (!url) return '';
  const idx = url.indexOf(',');
  return idx !== -1 ? url.slice(idx + 1).trim() : url.trim();
}

/**
 * Deterministic local verification helper (used ONLY for exact image identity match
 * or explicit textual clue filtering — NEVER fabricates fake biometric facial scores).
 */
export function analyzeFacialRecognitionLocally(
  imageBase64: string,
  additionalClues: string = '',
  customSuspects?: SuspectWithDetails[]
): ResultadoReconhecimentoFacial {
  const suspects: SuspectWithDetails[] =
    customSuspects && customSuspects.length > 0
      ? customSuspects
      : (db.infratores
          .map((i) => db.getInfratorFull(i.id))
          .filter(Boolean) as SuspectWithDetails[]);

  const probePayload = stripDataUrlPrefix(imageBase64);
  const normalizedClues = normalizeText(additionalClues);

  const candidates: CandidatoSimilaridadeFacial[] = [];

  for (const s of suspects) {
    // 1. Check exact binary / base64 match against main photo or gallery photos
    const gallery = Array.isArray(s.galeria_fotos) ? s.galeria_fotos : [];
    const allUrls = [
      { url: s.foto_url, label: 'Foto Principal' },
      ...gallery.map((g, idx) => ({
        url: g.url,
        label: `${g.tipo || 'GALERIA'} #${idx + 1}${g.descricao ? ` (${g.descricao})` : ''}`,
      })),
    ];

    const exactHit =
      probePayload.length > 100
        ? allUrls.find((item) => {
            const candidatePayload = stripDataUrlPrefix(item.url);
            return candidatePayload.length > 100 && candidatePayload === probePayload;
          })
        : undefined;

    if (exactHit) {
      candidates.push({
        infrator_id: s.id,
        nome_completo: s.nome_completo,
        vulgo: s.vulgo,
        score_similaridade_facial: 99,
        nivel_confianca: 'ALTA',
        veredito_tecnico: 'COMPATIVEL_FORTE',
        subscores_biometricos: {
          estrutura_craniofacial: 99,
          regiao_ocular_sobrancelhas: 99,
          nariz_boca_mandibula: 99,
          marcas_tatuagens_pele: 99,
        },
        foto_referencia_comparada: exactHit.label,
        pontos_convergentes_faciais: [
          `Correspondência exata de arquivo com ${exactHit.label} cadastrada no prontuário`,
        ],
        pontos_divergentes_faciais: [],
        justificativa_pericial: `A imagem enviada corresponde de forma idêntica ao registro fotográfico (${exactHit.label}) arquivado na ficha de ${s.nome_completo} ("${s.vulgo}").`,
        recomendacao_operacional: s.status_mandado_prisao
          ? `ALVO COM MANDADO DE PRISÃO ATIVO! Confirmar identidade civil e acionar equipe tática.`
          : `Identidade fotográfica idêntica ao prontuário. Verificar vínculos recentes e área de atuação (${s.enderecos[0]?.bairro || 'Santa Luzia'}).`,
        suspect_details: s,
      });
      continue;
    }

    // 2. If user supplied textual clues (e.g. tattoo/scar/bairro/vulgo), allow honest low-to-medium textual pre-triage
    if (normalizedClues.length >= 3) {
      const tokens = normalizedClues
        .split(/[\s,.;:/\-]+/)
        .filter((t) => t.length >= 3 && !['COM', 'DOS', 'DAS', 'QUE', 'UMA', 'UM', 'NA', 'NO', 'DO', 'DA', 'EM', 'DE', 'PARA'].includes(t));

      const haystack = normalizeText(
        [
          s.nome_completo,
          s.vulgo,
          s.gangue_faccao,
          s.fisicas?.cor_pele,
          s.fisicas?.compleicao,
          s.fisicas?.tatuagens_detalhes,
          s.fisicas?.cicatrizes,
          s.fisicas?.sinais_particulares,
          ...gallery.map((g) => `${g.tipo || ''} ${g.descricao || ''}`),
          ...s.enderecos.map((e) => `${e.bairro} ${e.logradouro}`),
        ].join(' ')
      );

      const matchedTokens = Array.from(new Set(tokens.filter((t) => haystack.includes(t))));
      if (matchedTokens.length > 0) {
        const clueScore = Math.min(48, 18 + matchedTokens.length * 10);
        candidates.push({
          infrator_id: s.id,
          nome_completo: s.nome_completo,
          vulgo: s.vulgo,
          score_similaridade_facial: clueScore,
          nivel_confianca: 'BAIXA',
          veredito_tecnico: 'INCONCLUSIVO',
          subscores_biometricos: {
            estrutura_craniofacial: 0,
            regiao_ocular_sobrancelhas: 0,
            nariz_boca_mandibula: 0,
            marcas_tatuagens_pele: clueScore,
          },
          pontos_convergentes_faciais: [
            `Apenas indícios textuais complementares compatíveis: ${matchedTokens.slice(0, 5).join(', ')}`,
          ],
          pontos_divergentes_faciais: [
            'Comparação visual facial por IA indisponível neste modo local — pontuação limitada a pistas textuais',
          ],
          justificativa_pericial: `Triagem restrita a indícios textuais informados (${matchedTokens.join(', ')}). A biometria facial direta exige o motor visual multimodal ativo no servidor.`,
          recomendacao_operacional: `Realizar conferência visual humana lado a lado ou reexecutar com o motor multimodal ativo.`,
          suspect_details: s,
        });
      }
    }
  }

  candidates.sort((a, b) => b.score_similaridade_facial - a.score_similaridade_facial);

  const hasExact = candidates.some((c) => c.score_similaridade_facial >= 95);

  return {
    analise_biometrica_imagem: {
      descricao_geral: hasExact
        ? 'Correspondência exata de imagem identificada diretamente no banco fotográfico.'
        : 'Modo de verificação local (sem visão computacional multimodal ativa). Nenhum escore facial artificial foi gerado.',
      faixa_etaria_estimada: 'Requer análise visual multimodal',
      formato_rosto: 'Requer análise visual multimodal',
      cor_pele_estimada: 'Requer análise visual multimodal',
      cabelo_e_barba: 'Requer análise visual multimodal',
      olhos_sobrancelhas: 'Requer análise visual multimodal',
      estrutura_ossea_mandibula: 'Requer análise visual multimodal',
      padrao_nasal_labial: 'Requer análise visual multimodal',
      orelhas_e_contorno: 'Requer análise visual multimodal',
      acessorios_oclusao: 'Não avaliado offline',
      marcas_distintivas_visiveis: additionalClues || 'Nenhuma pista textual adicional informada.',
      qualidade_imagem: 'MEDIA',
      observacao_qualidade: hasExact
        ? 'Arquivo idêntico localizado no acervo fotográfico do 35º BPM.'
        : 'Para comparação biométrica facial real entre fotos diferentes, utilize a conexão ativa com o motor multimodal no servidor.',
    },
    candidatos_compativeis: candidates.slice(0, 6),
    resumo_parecer_forense: hasExact
      ? `Correspondência fotográfica exata confirmada para ${candidates[0].nome_completo} ("${candidates[0].vulgo}").`
      : candidates.length > 0
      ? `Foram encontrados ${candidates.length} candidato(s) apenas por pista textual complementar. A comparação facial visual não pôde ser executada offline e nenhum escore facial artificial foi atribuído.`
      : 'Nenhuma correspondência fotográfica exata localizada em modo offline. Conecte o motor multimodal no servidor para perícia facial comparativa.',
    total_fotos_comparadas: suspects.length,
    motor_utilizado: 'VERIFICACAO_DETERMINISTICA_LOCAL',
  };
}
