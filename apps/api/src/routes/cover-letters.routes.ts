import type { FastifyInstance } from 'fastify';
import { saveCoverLetterSchema, type CoverLetterTarget } from '@jobtrack/shared';
import type { Deps } from '../deps.js';
import { notFound } from '../lib/errors.js';
import { deleteCoverLetter, findCoverLetter, saveCoverLetter } from '../services/cover-letters.service.js';

/**
 * The cover letter of an opening or an application, one per target, under the target's own
 * path. A missing letter is `{ coverLetter: null }` rather than a 404, so the web app can
 * tell "not written yet" from "no such opening".
 */
export async function coverLetterRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { repos } = deps;

  const targets: { path: string; targetType: CoverLetterTarget; missing: string }[] = [
    { path: '/api/openings/:id/cover-letter', targetType: 'opening', missing: 'No such opening' },
    { path: '/api/applications/:id/cover-letter', targetType: 'application', missing: 'No such application' },
  ];

  for (const { path, targetType, missing } of targets) {
    app.get(path, async (request) => {
      const { id } = request.params as { id: string };
      const { found, coverLetter } = await findCoverLetter(repos, targetType, id);
      if (!found) throw notFound(missing);
      return { coverLetter };
    });

    app.put(path, async (request) => {
      const { id } = request.params as { id: string };
      const { body } = saveCoverLetterSchema.parse(request.body);
      const coverLetter = await saveCoverLetter(repos, targetType, id, body);
      if (!coverLetter) throw notFound(missing);
      return { coverLetter };
    });

    app.delete(path, async (request, reply) => {
      const { id } = request.params as { id: string };
      await deleteCoverLetter(repos, targetType, id);
      return reply.status(204).send();
    });
  }
}
