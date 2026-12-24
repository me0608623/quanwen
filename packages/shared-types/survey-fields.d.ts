type Config = Record<string, unknown>;
type Item = { type: string; config?: Config | null; options?: { label: string }[] | null };
export function fieldName(variant: unknown): string | undefined;
export function metricLabels(c: Config): string[];
export function splitPath(label: string): string[];
export function fieldError(q: Item, index: number, questions: Item[]): string | undefined;
export function parseVector(c: Config, text?: string | null): number[] | null;
export function metricRule(c: Config, r: unknown): boolean;
export function metricMatch(c: Config, r: unknown, text?: string | null): boolean;
