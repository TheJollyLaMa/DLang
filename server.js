'use strict';
const { createServer } = require('./index');
const { createConversationOperator } = require('./services/conversation-operator.cjs');
const { createWordService } = require('./services/community-words.cjs');
const { createWordUsage } = require('./services/word-usage.cjs');
const { createVoiceRewardService } = require('./services/voice-rewards.cjs');
const { createCalendarService } = require('./services/community-calendar.cjs');
const { createArtworkReviews } = require('./services/artwork-reviews.cjs');
const { publicOrigins } = require('./services/cors.cjs');
const path = require('node:path');
const { verifyVoiceFunding } = require('./services/voice-pool-verification.cjs');
const { JsonRpcProvider, FetchRequest } = require('ethers');
const fs = require('node:fs/promises');
function start({ env = process.env, logger = console } = {}) {
  const conversation = createConversationOperator(env);
  const rpc = url => { const request = new FetchRequest(url); request.timeout = 8000; return new JsonRpcProvider(request); };
  const ensProvider = rpc(env.DLANG_ENS_RPC || 'https://ethereum-rpc.publicnode.com');
  const baseProvider = env.DLANG_VOICE_FUNDING_MANIFEST ? rpc(env.DLANG_BASE_RPC || 'https://mainnet.base.org') : null;
  let origins = [];
  try { origins = env.DLANG_WORD_ORIGIN ? publicOrigins(env.DLANG_WORD_ORIGIN, env.DLANG_PUBLIC_ORIGINS) : []; }
  catch (error) { logger.warn(`DLang public origins invalid: ${error.message}`); origins = []; }
  const wordService = env.DLANG_WORD_STORE && origins.length
    ? createWordService({ storePath: env.DLANG_WORD_STORE, origin: env.DLANG_WORD_ORIGIN, origins,
      roster: require('./public/dlang/pilot-roster.json'),
      ensProvider,
      reviewers: JSON.parse(env.DLANG_WORD_REVIEWERS || '[]') })
      .catch(error => { logger.warn(`DLang WORD service disabled: ${error.message}`); return null; })
    : null;
  const wordUsage = wordService && wordService.then(words => createWordUsage({
    words, storePath: path.join(path.dirname(env.DLANG_WORD_STORE), 'word-playback-counts.json')
  })).catch(error => { logger.warn(`DLang playback counts disabled: ${error.message}`); return null; });
  const voiceRewardService = env.DLANG_VOICE_REWARD_STORE && env.DLANG_VOICE_FUNDING_MANIFEST && wordService
    ? Promise.resolve(wordService).then(async words => createVoiceRewardService({
      storePath: env.DLANG_VOICE_REWARD_STORE, origin: env.DLANG_WORD_ORIGIN, words, ensProvider,
      roster: require('./public/dlang/pilot-roster.json'),
      funding: JSON.parse(await fs.readFile(env.DLANG_VOICE_FUNDING_MANIFEST, 'utf8')),
      verifyFunding: funding => verifyVoiceFunding(baseProvider, funding)
    })).catch(error => { logger.warn(`DLang voice rewards disabled: ${error.message}`); return null; })
    : null;
  // The calendar lives beside the word store on the same durable disk unless set explicitly.
  const calendarStore = env.DLANG_CALENDAR_STORE || (env.DLANG_WORD_STORE ? path.join(path.dirname(env.DLANG_WORD_STORE), 'community-calendar.json') : '');
  const admins = env.DLANG_CALENDAR_ADMINS ? env.DLANG_CALENDAR_ADMINS.split(',').map(value => value.trim()).filter(Boolean)
    : require('./public/dlang/calendar-admins.json').admins;
  const artworkReviews = calendarStore && origins.length
    ? createArtworkReviews({ storePath: path.join(path.dirname(calendarStore), 'artwork-visual-reviews.json'),
      library: require('./public/dlang/scene-library.json'), admins })
      .catch(error => { logger.warn(`DLang artwork reviews disabled: ${error.message}`); return null; })
    : null;
  const calendarService = calendarStore && origins.length
    ? createCalendarService({ storePath: calendarStore, origins,
      admins,
      seed: require('./public/dlang/community-calendar.json') })
      .catch(error => { logger.warn(`DLang community calendar disabled: ${error.message}`); return null; })
    : null;
  const server = createServer({
    wordService, wordUsage, voiceRewardService, calendarService, artworkReviews, wordOrigin: env.DLANG_WORD_ORIGIN, publicOrigins: origins.length ? origins : undefined,
    conversationService: conversation.service,
    conversationOrigins: conversation.allowedOrigins,
    conversationLivekitOrigin: conversation.livekitOrigin || undefined
  });
  if (!conversation.configured) logger.warn(`DLang private conversation disabled: ${conversation.reason}.`);
  server.once('close', () => { ensProvider.destroy(); baseProvider?.destroy(); void conversation.service?.close().catch(() => {}); });
  server.listen(Number(env.PORT || 8888), env.HOST || '127.0.0.1', () =>
    console.log(`DLang: http://127.0.0.1:${server.address().port}/`));
  return server;
}
module.exports = { start };
if (require.main === module) start();
