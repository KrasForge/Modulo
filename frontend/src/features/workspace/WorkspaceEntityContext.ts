import { createContext, useContext } from 'react';
import type { LifeOsEntity } from './lifeOs';
export const WorkspaceEntityContext = createContext<LifeOsEntity[] | null>(
  null,
);

const NONE: LifeOsEntity[] = [];
/** The records of the whole workspace. The shell collects them once; a plugin gets them if its manifest has entities.read. */
export const useWorkspaceEntities = (): LifeOsEntity[] => useContext(WorkspaceEntityContext) ?? NONE;
