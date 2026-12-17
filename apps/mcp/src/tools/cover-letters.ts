/**
 * Cover letter tools. The letter is written by the assistant, from the posting (an opening's
 * `description`) and the user's profile summary; these only store and read it, so the web app can
 * show it ready to copy when the user applies. One letter per opening or application.
 */

import { z } from 'zod';
import { coverLetterTargetSchema, saveCoverLetterSchema } from '@jobtrack/shared';
import type { Deps } from '@jobtrack/api/deps';
import { findCoverLetter, saveCoverLetter } from '@jobtrack/api/services/cover-letters';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { errorResult, jsonResult } from '../helpers.js';

const target = {
  targetType: coverLetterTargetSchema.describe(
    "'opening' for a saved opening, 'application' for one already applied to",
  ),
  id: z.string().min(1).describe('The id of that opening or application'),
};

function missing(targetType: string, id: string) {
  return errorResult(`No ${targetType} with id ${id}`);
}

export function registerCoverLetterTools(server: McpServer, deps: Deps): void {
  const { repos } = deps;

  server.registerTool(
    'save_cover_letter',
    {
      description:
        "Save the cover letter for a saved opening (or an application), so it is ready to copy when the user applies. Replaces any letter already saved for it: when get_opening or get_cover_letter shows one exists, tell the user and only replace it if they agree. Plain text with blank lines between paragraphs; no markdown. Converting the opening later moves the letter to the application.",
      inputSchema: z.object({ ...target, body: saveCoverLetterSchema.shape.body }),
    },
    async ({ targetType, id, body }) => {
      const letter = await saveCoverLetter(repos, targetType, id, body);
      return letter ? jsonResult({ saved: true, coverLetter: letter }) : missing(targetType, id);
    },
  );

  server.registerTool(
    'get_cover_letter',
    {
      description:
        'Get the cover letter saved for an opening or an application; `coverLetter` is null when none has been written yet.',
      inputSchema: z.object(target),
    },
    async ({ targetType, id }) => {
      const { found, coverLetter } = await findCoverLetter(repos, targetType, id);
      return found ? jsonResult({ coverLetter }) : missing(targetType, id);
    },
  );
}
