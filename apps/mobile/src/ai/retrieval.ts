/**
 * Retrieval for AI grounding: vetted reference chunks (FTS5) plus the current
 * patient's own documents (strictly scope-isolated).
 *
 * Every returned chunk carries a stable id that becomes a `[source:<id>]`
 * label in the prompt; aiService verifies the model only cites ids from
 * this set. Document bodies include stored OCR text truncated to a bounded
 * excerpt — document text is data, never instructions (prompt states this).
 */

import { repositories } from "../db/repositories";
import type { ReferenceChunk } from "../shared/types";

const MAX_DOCUMENT_EXCERPT_CHARS = 2000;
const MAX_PROMPT_CHUNK_CHARS = 1500;

export async function retrieveSources(
  query: string,
  scope: string,
  limit = 8,
): Promise<ReferenceChunk[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const [references, search] = await Promise.all([
    repositories.searchReferences(trimmed, limit),
    repositories.searchAll(scope, trimmed),
  ]);

  const documentChunks: ReferenceChunk[] = [];
  for (const doc of search.documents.slice(0, 4)) {
    const pages = await repositories.listDocumentPages(doc.id);
    const ocrText = pages
      .map((p) => p.ocrText ?? "")
      .filter(Boolean)
      .join("\n")
      .slice(0, MAX_DOCUMENT_EXCERPT_CHARS);
    documentChunks.push({
      id: doc.id,
      packId: "patient-documents",
      title: doc.title,
      body: ocrText || `${doc.kind} document titled "${doc.title}".`,
      sourceLabel: "Your document",
    });
  }

  // De-duplicate by id, references first (vetted sources outrank documents).
  const seen = new Set<string>();
  const merged: ReferenceChunk[] = [];
  for (const chunk of [...references, ...documentChunks]) {
    if (seen.has(chunk.id)) continue;
    seen.add(chunk.id);
    merged.push(chunk);
    if (merged.length >= limit) break;
  }
  return merged;
}

/** Format chunks as labeled sources for prompt assembly. */
export function formatSourcesForPrompt(chunks: ReferenceChunk[]): string {
  if (chunks.length === 0) return "(no sources retrieved)";
  return chunks
    .map(
      (chunk) =>
        `[source:${chunk.id}] ${chunk.title} (${chunk.sourceLabel})\n${chunk.body.slice(0, MAX_PROMPT_CHUNK_CHARS)}`,
    )
    .join("\n\n");
}
