/**
 * @file src/modules/comments/comments.mentions.parser.ts
 * @description Pure utility functions for parsing and normalizing comment
 * mentions. No database access, no side effects, no throwing.
 */

/**
 * Normalize candidate mention UUID strings.
 * - Trim surrounding whitespace
 * - Lowercase to canonical UUID form
 * - Deduplicate preserving first-appearance order
 * - Filter out empty strings
 *
 * Does NOT validate UUID format (Zod handles this at the HTTP boundary).
 * Does NOT validate user existence or project membership (service + repository handle that).
 *
 * @param ids - Raw mention array from validated input (may be undefined or null)
 * @returns Deduplicated, trimmed, lowercased string array (may be empty)
 */
export function normalizeMentionIds(
  ids: string[] | undefined | null,
): string[] {
  if (!ids || ids.length === 0) {
    return [];
  }

  return Array.from(
    new Set(
      ids.map((id) => id.trim().toLowerCase()).filter((id) => id.length > 0),
    ),
  );
}

/**
 * Extract `@`-mention handles from comment body text.
 * Returns unique handles (without the `@` prefix) in first-appearance order.
 *
 * MVP scope: pure utility exposed for unit tests and Phase 8 notification routing.
 * Phase 7B service does NOT resolve handles to user IDs — the client-provided
 * `mentions` UUID array is authoritative per the OpenAPI 3.1 contract.
 *
 * Handle pattern matches `@<identifier>` including optional email-style domains.
 * Resolution of ambiguous handles is deferred to Phase 8.
 *
 * @param body - Raw comment body text
 * @returns Array of unique handle strings (without `@` prefix)
 */
export function extractMentionHandles(body: string): string[] {
  if (!body || body.length === 0) {
    return [];
  }

  const pattern = /@([a-zA-Z0-9._%+-]+(?:@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})?)/g;
  const handles = new Set<string>();

  for (const match of body.matchAll(pattern)) {
    if (match[1] && match[1].length > 0) {
      handles.add(match[1]);
    }
  }

  return Array.from(handles);
}
