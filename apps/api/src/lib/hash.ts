/**
 * A change-detection fingerprint for `text`, not a security hash. It only decides whether
 * something derived from the text (an embedding, a fit score) needs recomputing, so a fast,
 * dependency-free non-crypto hash is the right tool. Two FNV-1a passes with different seeds,
 * concatenated, keep the collision risk low enough for that job without pulling in
 * `node:crypto`, which would keep its callers out of the browser build.
 */
export function hashText(text: string): string {
  const pass = (seed: number): string => {
    let hash = seed;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  };
  return pass(0x811c9dc5) + pass(0x9e3779b9);
}
