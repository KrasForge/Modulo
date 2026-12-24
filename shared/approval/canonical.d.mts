export const decisionFields: string[];
export const signoffFields: string[];
export function readStatement(statement: string): Record<string, string> | undefined;
export function canonicalDecision(fields: Record<string, string>): string;
