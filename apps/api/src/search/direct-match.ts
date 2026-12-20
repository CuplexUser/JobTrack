/**
 * Direct text matches: documents that literally contain what was typed.
 *
 * Fusing ranks rewards documents *both* retrievers found, so a title typed word for word
 * could lose to a dozen loosely related ones: first in the lexical list, but absent from the
 * semantic one because a long ad diluted its vector. Someone who types a title wants that
 * title, so these matches are ranked ahead of the fusion, which only orders them within a tier.
 */

import { normalizeText } from '@jobtrack/shared';

/** How directly a document matches. Lower is better. */
export const DirectTier = {
  /** The title or company is exactly the query. */
  Exact: 0,
  /** The title or company contains the query as whole words. */
  Phrase: 1,
  /** The same, but the last word continues: the query is still being typed. */
  PhraseStart: 2,
  /** Inside a word, as in "utvecklare" and "Systemutvecklare". */
  Compound: 3,
  /** Every word is there, spread over title, company, location and tags. */
  AllWords: 4,
  /** The body mentions the query as whole words. */
  Body: 5,
} as const;

export type DirectTier = (typeof DirectTier)[keyof typeof DirectTier];

/** Shorter queries match inside words by accident: "ai" is in "maintenance". */
const MIN_COMPOUND_CHARS = 4;

/** A document's text, normalized once per rebuild rather than once per query. */
export interface DirectText {
  headings: string[];
  fields: string;
  body: string;
}

/**
 * Lowercase words with single spaces between, so "AI- och" and "ai och" compare equal. `#`
 * and `+` are kept, since without them "C#" and "C++" would both be the letter C.
 */
function toWords(input: string): string {
  return normalizeText(input)
    .replace(/[^\p{L}\p{N}#+]+/gu, ' ')
    .trim();
}

export function directText(doc: {
  title: string;
  company: string;
  location: string;
  tags: string;
  body: string;
}): DirectText {
  const fields = [doc.title, doc.company, doc.location, doc.tags].map(toWords);
  return {
    headings: fields.slice(0, 2).filter(Boolean),
    fields: fields.join(' '),
    body: toWords(doc.body),
  };
}

const hasWords = (text: string, words: string) => ` ${text} `.includes(` ${words} `);
const hasWordStart = (text: string, words: string) => ` ${text}`.includes(` ${words}`);
const hasInside = (text: string, words: string) =>
  words.length >= MIN_COMPOUND_CHARS && text.includes(words);

/** A matcher for one query, returning the best tier a document reaches or null for none. */
export function directMatcher(query: string): (text: DirectText) => DirectTier | null {
  const phrase = toWords(query);
  // A single letter is a search barely begun, and starts a word in nearly everything.
  if (phrase.length < 2) return () => null;
  const words = phrase.split(' ');

  return ({ headings, fields, body }) => {
    if (headings.includes(phrase)) return DirectTier.Exact;
    if (headings.some((heading) => hasWords(heading, phrase))) return DirectTier.Phrase;
    if (headings.some((heading) => hasWordStart(heading, phrase))) return DirectTier.PhraseStart;
    if (headings.some((heading) => hasInside(heading, phrase))) return DirectTier.Compound;
    if (words.every((word) => hasWordStart(fields, word) || hasInside(fields, word))) {
      return DirectTier.AllWords;
    }
    return hasWords(body, phrase) ? DirectTier.Body : null;
  };
}
