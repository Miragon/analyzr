// Types for lib/descriptive.mjs (eval:descriptive's model transforms), for the
// TypeScript part of eval/tools.

export type Variant = 'engine-stripped' | 'descriptive' | 'pools' | 'tasks' | 'no-docs' | 'own-words';

/** The cumulative variants, in the order they apply (each on top of the previous one). */
export declare const CUMULATIVE: readonly Variant[];
/** Every variant: the cumulative ones, then own-words beside them. */
export declare const VARIANTS: readonly Variant[];
export declare const ENGINE_NAMESPACES: readonly string[];

/** An inter-model message endpoint: its direction and the pools of its partners. */
export interface MessagePartners {
  direction: 'out' | 'in';
  /** Black-box pool names, sorted, at least one. */
  partners: string[];
}

/** The names a transform writes (by element id). */
export interface TransformNames {
  /** Call activities: the callee's name, or `null` (or left out) to keep its own name. */
  callees: Record<string, string | null>;
  /** Call activities that stay such, without a target. */
  untargeted?: readonly string[];
  /** Message endpoints that talk to another model (no message flow inside the file). */
  messages: Record<string, MessagePartners>;
}

/** What the transforms of one model need from the landscape. */
export interface TransformContext extends TransformNames {
  /** The same for own-words. */
  ownWords: TransformNames;
}

/** Applies the cumulative variants one after the other, and own-words beside them; the XML of each. */
export declare function transformModel(xml: string, ctx: TransformContext): Promise<Record<Variant, string>>;
/** Parses and writes `xml` with the transforms' bpmn-moddle setup, changing nothing. */
export declare function roundTrip(xml: string): Promise<string>;
/** The new id of an element: `Activity_0k3x9ab`, a hash of its ref. */
export declare function neutralId(type: string, modelKey: string, id: string): string;
/** `text` with every id of `ids` that stands in it as a word replaced, in their order. */
export declare function renameInText(text: string, ids: ReadonlyMap<string, string>): string;
/** Every id of a model with the neutral one that takes its place. */
export declare function neutralIds(modelKey: string, xml: string): Promise<Map<string, string>>;
/** A model with `ids` in place of its own; its documentations name the new ids of `all`, or are left out. */
export declare function renameIds(
  xml: string,
  ids: ReadonlyMap<string, string>,
  all: ReadonlyMap<string, string>,
  options?: { docs?: boolean },
): Promise<string>;
