/**
 * MCP prompts: ready-made workflows an MCP client offers as commands (in Claude Desktop,
 * the "+" menu). Each one is a script, not logic. It tells the model which JobTrack tools to
 * call and in what order, so a routine job-search chore runs the same careful way every
 * time instead of depending on how the request happened to be worded.
 *
 * Two rules run through all of them: read before writing, and ask the user before any change
 * they did not already ask for. The tools deliberately have no delete, and these prompts
 * never archive or change a status without a yes.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { GetPromptResult } from '@modelcontextprotocol/sdk/types.js';

function userPrompt(text: string): GetPromptResult {
  return { messages: [{ role: 'user', content: { type: 'text', text } }] };
}

export const PROMPT_NAMES = [
  'weekly_review',
  'triage_openings',
  'find_openings',
  'log_email_update',
  'prepare_application',
  'write_cover_letters',
  'interview_prep',
  'draft_outreach',
] as const;

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    'weekly_review',
    {
      title: 'Weekly job search review',
      description: 'Go through what is waiting on you, decide on follow-ups and quiet applications, and summarize the week.',
    },
    () =>
      userPrompt(`Run my weekly job search review using the JobTrack tools.

1. Call get_agenda and get_dashboard.
2. Follow-ups due: for each, tell me what it is and when I applied, and suggest a short follow-up message I could send. Ask whether to push the follow-up date out (update_application with a new followUpOn) or mark a response (change_application_status).
3. Gone quiet: list them with how many days they have been silent. Suggest which look worth one more nudge and which to mark ghosted. Only after I confirm, call bulk_change_status for the ones I choose, with a comment saying why.
4. Idle openings: list them oldest first and ask, for each, whether to apply now (convert_opening_to_application), keep it, or archive it (update_opening with archived: true).
5. Reconnect: for each person due, say who they are and when we last spoke, and suggest a short check-in message. After I say I have reached out, log it with log_interaction and set the next reconnectOn; if I want to skip someone, push their reconnectOn out with update_contact.
6. Finish with a short summary: applications this month, response rate, the funnel, and the one or two things most worth doing this week.

Keep it concise and do not change anything I have not agreed to.`),
  );

  server.registerPrompt(
    'triage_openings',
    {
      title: 'Triage saved openings',
      description: 'Decide, opening by opening, what to apply to, what to research and what to let go.',
    },
    () =>
      userPrompt(`Help me triage my saved job openings in JobTrack.

1. Call list_openings with sort set to 'fit'. If the rows carry a fit score, work through them best first and use the reasons; if they do not, I have no profile yet, so mention that filling one in (Settings in JobTrack, or update_profile) would rank these for me. Call get_opening when you need the full posting or its notes. A row with missingDescription was saved without its ad, so do not trust its score; offer to add the ad's text with update_opening (description).
2. For each opening, call check_duplicate with its company and title so you know whether I have applied there before and how that went (get_application on a prior match if it matters).
3. Give me a table: company, title, location, how long it has been saved, prior history at the company, who I know there (the contacts check_duplicate returns), and your recommendation (apply / research first / archive) with a one-line reason.
4. Then ask me what to do. For the ones I want to apply to, call convert_opening_to_application. For the ones I want gone, call update_opening with archived: true. Do nothing without my go-ahead.`),
  );

  server.registerPrompt(
    'find_openings',
    {
      title: 'Find new openings',
      description: 'Search the job platforms and APIs you listed, in your priority order, and suggest the postings that fit.',
    },
    () =>
      userPrompt(`Find new job openings for me.

1. Call get_profile to learn what I am looking for, and get_job_sources for where to look. If my profile is empty, stop and suggest I fill it in first (Settings in JobTrack, or update_profile).
2. Search the sources in priority order, APIs and platforms alike, following each one's notes. Use whatever search or fetch tools you have; if you cannot reach a source, say so and move on. Search my target titles in my top-priority locations first.
3. Call score_postings on what you found (with the full ad text as the description whenever you can read it), then call check_duplicate on the best ones so you skip anything I already have.
4. Give me a table of the ten best: company, title, location, source, fit score with its main reasons, and the link.
5. Ask which to save. Only for the ones I pick, call capture_posting with the link and save: true, or create_opening when there is no link that can be read. The complete ad text belongs in description, word for word, because the fit score is computed from it; your own comments go in notes. For an ad found on Platsbanken, save its Platsbanken link (https://arbetsformedlingen.se/platsbanken/annonser/<id>), not the employer's application page, and put the last day to apply in deadlineOn rather than in the notes.`),
  );

  server.registerPrompt(
    'log_email_update',
    {
      title: 'Log an email from an employer',
      description: 'Paste an email (rejection, interview invite, recruiter reply) and record it on the right application.',
      argsSchema: { email: z.string().describe('The email text, pasted in full') },
    },
    ({ email }) =>
      userPrompt(`Record this email from an employer in JobTrack.

<email>
${email}
</email>

1. Work out the company, the role, and what the email means: a rejection, a recruiter reaching out for a call (status screening), an invitation to a test such as Assessio, Alva Labs or a coding test (status assessment), an interview invitation, an offer, or just an automatic acknowledgement that the application is being processed (no status change; it stays applied).
2. Find the application: list_applications with q set to the company (and the role if the company has several). If more than one could match, show me the candidates and ask. If none exists, tell me and offer to create it with create_application (call check_duplicate first).
3. Tell me the change you intend to make, then, once I agree:
   - a status change goes through change_application_status, with occurredOn set to the email's date when it has one and a short comment summarizing the email;
   - a scheduled call or interview also gets followUpOn set to that date via update_application;
   - anything worth remembering (names, times, next steps) goes into a note with create_note, attached to the application.
4. Confirm what was recorded.`),
  );

  server.registerPrompt(
    'prepare_application',
    {
      title: 'Prepare an application',
      description:
        'Gather everything known about a saved opening or application and write a tailored cover letter, saved so it is ready when you apply.',
      argsSchema: { id: z.string().describe('The id of a saved opening or an application') },
    },
    ({ id }) =>
      userPrompt(`Help me prepare a job application with JobTrack. The id is ${id}.

1. Call get_opening with that id; if there is no such opening, call get_application instead. The posting text is in the opening's description (or in its notes, if description is empty). Note whether it already has a coverLetter.
2. Call get_profile: its summary is my CV and the experience I want to draw on. Call get_company for the employer, to see my history there and any notes I have kept.
3. Summarize the role: what they are asking for, the must-haves versus nice-to-haves, and anything in my history with this company that I should keep in mind.
4. If the profile summary is empty, ask me for my CV or the experience I want to highlight before going on. Then draft a tailored cover letter, in the language the posting is written in. Keep it specific to the posting, plain text with blank lines between paragraphs, and under 350 words.
5. When I am happy with it, save it with save_cover_letter (targetType 'opening' or 'application', whichever the id is). If a letter is already saved, show me what will be replaced and only save once I agree.
6. If it is an opening and I say I have applied, call convert_opening_to_application; the letter moves to the new application by itself.`),
  );

  server.registerPrompt(
    'write_cover_letters',
    {
      title: 'Write cover letters for saved openings',
      description:
        'Draft and save a cover letter for each saved opening that does not have one yet, best fit first, so they are ready when you apply.',
      argsSchema: {
        limit: z.string().optional().describe('How many openings to write for at most (default 10)'),
        minFit: z.string().optional().describe('Skip openings whose fit score is below this (0 to 100)'),
      },
    },
    ({ limit, minFit }) => {
      const max = Number.parseInt(limit ?? '', 10);
      const count = Number.isFinite(max) && max > 0 ? max : 10;
      const floor = Number.parseInt(minFit ?? '', 10);
      const fitFilter = Number.isFinite(floor) ? `, with minFit set to ${floor}` : '';
      return userPrompt(`Write cover letters for my saved job openings in JobTrack, so each one is ready when I apply.

1. Call get_profile. Its summary is my CV and the experience to draw on. If the summary is empty, stop and ask me for my CV (or suggest I fill in the profile in JobTrack's Settings) before writing anything.
2. Call list_openings with sort set to 'fit'${fitFilter}. Keep only the openings with hasCoverLetter false, and take at most ${count} of them, best fit first.
3. For each of those openings, one at a time:
   - call get_opening for the full posting (it is in description, or in notes if description is empty);
   - write a cover letter tailored to that posting, in the language the posting is written in: specific about why my experience fits what they ask for, plain text with blank lines between paragraphs, under 350 words, no placeholders I would have to fill in;
   - save it with save_cover_letter (targetType 'opening').
   If a posting is too thin to write a real letter for, skip it and say so rather than writing a generic one.
4. Finish with a short list: each opening (company and title) you wrote a letter for, the ones you skipped and why, and how many openings still have no letter. Remind me that the letters are on each opening's page in JobTrack, ready to copy and edit.`);
    },
  );

  server.registerPrompt(
    'interview_prep',
    {
      title: 'Interview preparation',
      description: 'Build an interview prep sheet from an application, its history and your notes.',
      argsSchema: { id: z.string().describe('The id of the application') },
    },
    ({ id }) =>
      userPrompt(`Help me prepare for an interview. The JobTrack application id is ${id}.

1. Call get_application for the role, its status history and notes, and get_company for the employer and my other applications there.
2. Write a prep sheet: what the role is about, what they will likely probe given the posting, where my history at this company (earlier rounds, earlier rejections and their stated reasons) should shape my answers, and questions worth asking them.
3. Suggest a few likely interview questions with a note on how to approach each.
4. Offer to save the prep sheet as a note on the application (create_note), and to set followUpOn to the interview date if I tell you when it is.`),
  );

  server.registerPrompt(
    'draft_outreach',
    {
      title: 'Reach out to someone you know',
      description: 'Find the people you know at a company and draft a message asking for a referral or an introduction.',
      argsSchema: {
        target: z.string().describe('A company name, or the id of an opening or application'),
      },
    },
    ({ target }) =>
      userPrompt(`Help me reach out to someone I know about a job. The target is: ${target}

1. If that looks like an id, call get_opening with it, and if there is no such opening, get_application. Otherwise treat it as a company name. Either way, work out the company and, when there is one, the role.
2. Call list_contacts with company set to that employer. Also call check_duplicate for the company (and the role) so you know my history there.
3. Show me who I know there: name, their job title, how I know them, and when we last spoke (get_contact for anyone whose history matters). Suggest who is best placed to help, and why. A recruiter or someone I have talked to recently usually beats a connection I have never spoken to.
4. If I know nobody there, say so plainly and suggest how I might find a warm introduction instead (for example people at companies I know who used to work there). Do not invent contacts.
5. Once I pick someone, draft a short, specific message for the channel I choose: who I am, the role, why them, and one clear ask. Keep it under 120 words and match how well we know each other.
6. After I confirm I have sent it, call log_interaction (direction outbound, a one-line summary, reconnectOn about a week out), and if there is an opening or application, link_contact with role 'contact', or 'referral' if they agree to refer me.`),
  );
}
