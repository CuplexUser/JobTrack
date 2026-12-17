/**
 * Server entry point.
 *
 * Order matters here: the database opens, the lexical index builds, the server starts
 * answering — and only then does the embedding model load, in the background. Waiting on a
 * 130 MB download before the first request would be a poor trade for a local app.
 */

import { loadConfig, loadEnvFile } from './config.js';
import { createRepos } from './db/create-repos.js';
import { buildApp } from './app.js';
import { SearchIndex } from './search/index.js';
import { DisabledEmbedder, type Embedder } from './search/embedder.js';
import { TransformersEmbedder } from './search/transformers-embedder.js';
import { startBackgroundJobs, type BackgroundJobs } from './jobs/scheduler.js';

// `.env` first: nothing else reads it, and everything below is configured from it.
loadEnvFile();
const config = loadConfig();
const repos = await createRepos(config);

const embedder: Embedder = config.semanticSearchEnabled
  ? new TransformersEmbedder({
      model: config.embeddingModel,
      cacheDir: config.modelCacheDir,
      onError: (error) => {
        console.warn('[search] semantic model unavailable, staying lexical-only:', error);
      },
    })
  : new DisabledEmbedder();

const search = new SearchIndex({
  repos,
  embedder,
  log: (message, error) => console.warn(`[search] ${message}`, error ?? ''),
});

// Started once the server listens, below.
let jobs: BackgroundJobs | undefined;
const app = await buildApp({ repos, search, config }, { logger: true, onWrite: () => jobs?.refreshFitSoon() });

await search.start();

await app.listen({ host: config.host, port: config.port });
jobs = startBackgroundJobs({ repos, search, config }, { log: (message, error) => console.warn(`[jobs] ${message}`, error ?? '') });
console.log(`JobTrack API on http://${config.host}:${config.port} (driver: ${config.driver})`);
if (config.semanticSearchEnabled) {
  console.log('[search] lexical index ready; embedding model loading in the background');
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void (async () => {
      jobs?.stop();
      search.stop();
      await app.close();
      await repos.close();
      process.exit(0);
    })();
  });
}
