/**
 * How an embedding is stored: its 32-bit floats as raw bytes, in the machine's own order, which
 * is little-endian everywhere Node and browsers run.
 *
 * It used to be a JSON array in `embedding`, about five times the size, and parsing that for
 * every row was most of the cost of reading the table. Rows written that way, by an earlier
 * version or one still running next to this one, are recognized by their non-empty array.
 * The array wins over any bytes in the same row: a version that knows no bytes would have
 * updated the one and left the other behind.
 */

import type { SearchVectorRow } from '../db/schema.js';

const BYTES_PER_FLOAT = 4;

export function vectorToBytes(vector: Float32Array): Uint8Array {
  return new Uint8Array(vector.slice().buffer);
}

export function bytesToVector(bytes: Uint8Array): Float32Array {
  // Copied first: a driver may return a view at an offset a Float32Array cannot start on.
  return new Float32Array(new Uint8Array(bytes).buffer);
}

export interface StoredVector {
  vector: Float32Array;
  /** Read from the JSON array, so the row should be rewritten as bytes. */
  legacy: boolean;
}

/** The vector a row holds, or null when it holds none that matches its declared length. */
export function readVector(row: Pick<SearchVectorRow, 'embedding' | 'vector' | 'dim'>): StoredVector | null {
  if (Array.isArray(row.embedding) && row.embedding.length > 0) {
    return { vector: Float32Array.from(row.embedding as number[]), legacy: true };
  }
  if (!row.vector || row.vector.byteLength !== row.dim * BYTES_PER_FLOAT) return null;
  return { vector: bytesToVector(row.vector), legacy: false };
}

/** The columns that store a vector. `embedding` is emptied, never omitted: it is not nullable. */
export function vectorColumns(vector: Float32Array): Pick<SearchVectorRow, 'embedding' | 'vector' | 'dim'> {
  return { dim: vector.length, embedding: [], vector: vectorToBytes(vector) };
}
