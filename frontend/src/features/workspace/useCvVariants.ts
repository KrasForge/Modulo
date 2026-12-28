import { useCallback, useState } from 'react';
import { CV_HEADER_NAMESPACE } from './cvDocument';
import { CV_VARIANTS_SCHEMA, MAIN_CV, cvVariant, emptyCvVariants, parseCvVariants, type CvVariants } from './cvVariants';
import { useServerWorkspaceStore } from './useWorkspaceStore';

export function useCvVariants() {
  const [variants, set] = useServerWorkspaceStore<CvVariants>(CV_HEADER_NAMESPACE, 'variants', CV_VARIANTS_SCHEMA, emptyCvVariants(), parseCvVariants, undefined, 'CVs');
  const [selected, select] = useState(MAIN_CV);
  const change = useCallback((update: (current: CvVariants) => CvVariants) => { set(update); }, [set]);
  return { variants, variant: cvVariant(variants, selected), select, change };
}
