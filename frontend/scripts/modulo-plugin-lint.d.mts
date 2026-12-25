export interface ClosedWorldViolation {
  code: string;
  pluginId: string;
  message: string;
}

export interface ClosedWorldAdrAmendment {
  adrId: string;
  justification: string;
  cannotUseCustomEntityBuilder190: boolean;
  cannotUseWasmPolyglotRunner084: boolean;
  cannotUseDeclarativeProtocolBridge092: boolean;
}

export const CLOSED_WORLD_PACK_QUOTAS: Record<string, number>;

export function validateManifest(raw: unknown): string[];
export function checkDirectDbFsBypass(pluginId: string, imports: string[]): ClosedWorldViolation[];
export function validateClosedWorldPlugin(
  manifest: unknown,
  adrAmendment?: ClosedWorldAdrAmendment | null,
): ClosedWorldViolation[];
export function validateClosedWorldRegistry(
  registry: unknown,
  adrAmendment?: ClosedWorldAdrAmendment | null,
): ClosedWorldViolation[];
