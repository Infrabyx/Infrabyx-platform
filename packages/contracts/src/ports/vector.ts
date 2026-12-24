// VECTOR port (IPB-01 §01.4.4.2; LawDocs PR-LD-08; R1-D-604): the nearest neighbours of a vector among
// one tenant's. A vector made from CONFIDENTIAL text is CONFIDENTIAL, so an adapter keeps it in India.
// For passages of documents use `RetrievalService` of `@infrabyx/ai`: it makes the vectors, seals the
// text, searches by word and by meaning and checks each resource. This port is for a product that has
// vectors of its own.
import { z } from "zod";
import type { Port, PortCall } from "./common.js";
import { classed } from "./payload-class.js";
import { SearchCollection } from "./search.js";

const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");

export const VECTOR_METRICS = ["cosine", "l2", "inner_product"] as const;
export type VectorMetric = (typeof VECTOR_METRICS)[number];
const Values = classed(z.array(z.number().finite()).min(1).max(4_096), "CONFIDENTIAL");
const Attributes = internal(
  z.record(z.string().regex(/^[a-z][a-z0-9_]{0,62}$/), z.string().max(200)),
);

export const VectorItem = z
  .object({
    id: internal(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/)),
    values: Values,
    attributes: Attributes.optional(),
  })
  .strict();
export type VectorItem = z.infer<typeof VectorItem>;

export const VectorCollection = z
  .object({
    name: SearchCollection,
    dims: internal(z.number().int().min(1).max(4_096)),
    metric: internal(z.enum(VECTOR_METRICS)),
  })
  .strict();
export type VectorCollection = z.infer<typeof VectorCollection>;

export interface VectorMatch {
  id: string;
  /** Larger is nearer, whatever the metric. */
  score: number;
}
export type VectorCall = PortCall & { tenantId: string };

export interface VectorPort extends Port {
  /** Does nothing when the same collection is there; refuses another size or metric under its name. */
  createCollection(c: VectorCollection, call: VectorCall): Promise<void>;
  upsert(collection: string, items: readonly VectorItem[], call: VectorCall): Promise<void>;
  query(
    collection: string,
    values: readonly number[],
    k: number,
    call: VectorCall & { filters?: Readonly<Record<string, string>> },
  ): Promise<VectorMatch[]>;
  delete(collection: string, ids: readonly string[], call: VectorCall): Promise<number>;
}
