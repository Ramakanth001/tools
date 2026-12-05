const { searchDistanceCorpus } = require('./distanceSearch');
const { createLexicalRanker } = require('./distanceLexicalRanker');
const { prepareEnglishBodyIndex } = require('./distanceEnglishBody');
const { prepareGroundedPassageIndex } = require('./distanceEnglishPassages');
const model = require('../data/distance-english-lexical-model.json');

function createDistanceSearchService({ search = searchDistanceCorpus, useEnglish = true } = {}) {
  const englishOptions = useEnglish ? {
    corpusGroundedEnglish: true,
    experimentalSingleUnitTitles: true,
    experimentalEnglishBodies: true,
    experimentalEnglishPassages: true,
    lexicalRanker: createLexicalRanker({ ...model, protectStrongQuestion: true }),
  } : null;
  return {
    invalidate() {
      englishOptions?.lexicalRanker.clear();
    },
    async prepare(pool) {
      if (!englishOptions || !pool) return;
      // These loaders read the full corpus. Building them together competes for
      // PostgreSQL CPU and can time out before any of the caches is ready.
      await prepareGroundedPassageIndex(pool);
      await prepareEnglishBodyIndex(pool);
      await englishOptions.lexicalRanker.prepare(pool);
    },
    async searchDistanceCorpus(pool, request) {
      let rankingFallback;
      if (pool && englishOptions) {
        try {
          const result = await search(pool, { ...request, ...englishOptions });
          if (result.timings?.englishGroundingUnavailable) {
            return { ...result, rankingProfile: 'classic', rankingFallback: 'english_grounding_unavailable' };
          }
          return { ...result, rankingProfile: 'english' };
        } catch (error) {
          // The expanded path depends on additional corpus fields. Try classic
          // retrieval for older indexes and transient expansion failures.
          rankingFallback = ['42P01', '42703'].includes(error?.code) ? 'index_incompatible' : 'english_retrieval_failed';
        }
      }
      const result = await search(pool, request);
      return { ...result, rankingProfile: 'classic', ...(rankingFallback ? { rankingFallback } : {}) };
    },
  };
}

module.exports = { createDistanceSearchService };
