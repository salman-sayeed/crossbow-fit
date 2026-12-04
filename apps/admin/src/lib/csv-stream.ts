// Streams a CSV file chunk by chunk (keyset pages from core), so a big export never sits in memory.
import { csvLine } from "@crossbow/core/db/admin";

export function csvResponse<C>(
  filename: string,
  columns: readonly string[],
  first: C,
  load: (cursor: C) => Promise<{ rows: Record<string, unknown>[]; next: C | null }>,
): Response {
  const enc = new TextEncoder();
  let cursor: C | null = first;
  let started = false;
  const stream = new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      if (!started) {
        started = true;
        ctrl.enqueue(enc.encode(`﻿${csvLine(columns)}`)); // BOM: Excel reads Bangla names as UTF-8
      }
      if (cursor === null) return ctrl.close();
      try {
        const { rows, next } = await load(cursor);
        ctrl.enqueue(enc.encode(rows.map((r) => csvLine(columns.map((c) => r[c]))).join("")));
        cursor = next;
        if (cursor === null) ctrl.close();
      } catch (e) {
        ctrl.error(e);
      }
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}

export const todayStamp = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
