/**
 * What the code of each plugin can reach: a walk over the declarations its entry uses, with the types of TypeScript.
 * It finds the state namespaces, server paths and hosts that a plugin asks for, and is the first draft of
 * src/features/workspace/plugins/grants.json. A person decides what goes into that file.
 */
import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';

export interface Reach { db_scope: string[]; hosts: string[]; images: boolean }

const STATE: Record<string, 'state' | 'workspace' | 'session'> = {
  useDurableRecord: 'state', usePluginState: 'state', usePluginNamespace: 'state', useToolStore: 'state', state: 'state',
  useServerWorkspaceStore: 'workspace', useWorkspaceDurableRecord: 'workspace', workspaceState: 'workspace', useWorkspaceStateRecords: 'workspace',
  sharedValue: 'session', setSharedValue: 'session', subscribeShared: 'session',
};
const NOTES_WRITE = new Set(['createNote', 'updateNote', 'restoreNote', 'deleteNote', 'anchorNote', 'addTag', 'removeTag', 'createLink', 'removeLink', 'onNewNote']);
const NOTES_READ = new Set(['notes', 'firstNotes', 'links', 'tags', 'trashedNotes', 'noteRevisions', 'allLinks', 'graphLinks', 'allNotes', 'outgoing']);
/** Tables that name records by a property. */
const TABLES: Record<string, 'state' | 'workspace'> = { 'operationalSchemas.ts': 'state', 'operationalPortable.ts': 'state', 'workspacePortableState.ts': 'workspace' };
/** Hosts whose programming interfaces are called. Other addresses in the code are only links to click. */
const CALLED = new Set(['api.github.com', 'openlibrary.org', 'musicbrainz.org', 'api.themoviedb.org', 'www.googleapis.com', 'api.crossref.org']);

/** Calls whose namespace is only known while the program runs. A person has to see which ones are meant. */
export const unresolved = new Set<string>();

export function reachability(root: string) {
  const config = ts.getParsedCommandLineOfConfigFile(resolve(root, 'tsconfig.json'), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined })!;
  const program = ts.createProgram(config.fileNames, config.options);
  const checker = program.getTypeChecker();
  const source = resolve(root, 'src');
  /** The shell is Modulo's own; a plugin only names it. */
  const outside = (file: string) => !file.startsWith(source) || /\/__tests__\/|\/plugins\/(?:catalog|PluginProvider|generated|frame|pluginsContext)|\/src\/features\/auth\/|\/src\/features\/workspace\/plugins\.ts$/.test(file);

  const literals = (type: ts.Type): string[] => (type.isUnion() ? type.types.flatMap(literals) : type.isStringLiteral() ? [type.value] : []);
  const textsOf = (node: ts.Expression): string[] => {
    if (ts.isConditionalExpression(node)) return [...textsOf(node.whenTrue), ...textsOf(node.whenFalse)];
    if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(textsOf);
    if (ts.isSpreadElement(node)) return checker.getTypeArguments(checker.getTypeAtLocation(node.expression) as ts.TypeReference).flatMap(literals);
    return literals(checker.getTypeAtLocation(node));
  };
  const real = (symbol: ts.Symbol | undefined): ts.Symbol | undefined =>
    (symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);

  // Core's interface is implemented by one class.
  const core = program.getSourceFile(resolve(source, 'core/CoreAPIImpl.ts'));
  const implementation = new Map<string, ts.Declaration>();
  const collect = (node: ts.Node): void => { if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) implementation.set(node.name.text, node); ts.forEachChild(node, collect); };
  if (core) collect(core);

  const memo = new Map<ts.Node, { uses: Set<ts.Node>; scopes: Set<string>; hosts: Set<string>; images: boolean }>();
  function visit(declaration: ts.Node) {
    const known = memo.get(declaration);
    if (known) return known;
    const found = { uses: new Set<ts.Node>(), scopes: new Set<string>(), hosts: new Set<string>(), images: false };
    memo.set(declaration, found);
    const text = (value: string) => {
      const path = /^\/api\/[A-Za-z0-9_/-]*/.exec(value)?.[0].replace(/\/+$/, '');
      if (path && path !== '/api') found.scopes.add(`api:${path}`);
      const host = /^https:\/\/([a-z0-9.-]+)/.exec(value)?.[1];
      if (host && CALLED.has(host)) found.hosts.add(host);
    };
    const name = declaration.getSourceFile().fileName.split('/').pop()!;
    const walk = (node: ts.Node): void => {
      if (TABLES[name] && ts.isPropertyAssignment(node) && node.name.getText() === 'namespace' && ts.isStringLiteral(node.initializer)) found.scopes.add(`${TABLES[name]}:${node.initializer.text}`);
      if (ts.isTypeNode(node)) return;
      if (ts.isStringLiteralLike(node)) text(node.text);
      if (ts.isTemplateExpression(node)) text(node.head.text);
      if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && ['img', 'video', 'audio'].includes(node.tagName.getText())) found.images = true;
      if (ts.isCallExpression(node)) {
        const name = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : ts.isIdentifier(node.expression) ? node.expression.text : '';
        const kind = Object.hasOwn(STATE, name) ? STATE[name] : undefined;
        const [first] = node.arguments;
        if (kind && first && !textsOf(first).length && !outside(node.getSourceFile().fileName)) unresolved.add(`${relative(source, node.getSourceFile().fileName)}:${node.getSourceFile().getLineAndCharacterOfPosition(node.pos).line + 1} ${node.getText().slice(0, 90)}`);
        if (kind && first) for (const namespace of textsOf(first)) if (/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(namespace)) found.scopes.add(`${kind}:${namespace}`);
        // `request('/notes')` of workspaceApi.ts and similar helpers that add the beginning themselves.
        if (first && node.getSourceFile().fileName.endsWith('/workspace/workspaceApi.ts') && name === 'request') {
          const path = ts.isTemplateExpression(first) ? first.head.text : ts.isStringLiteralLike(first) ? first.text : '';
          text(`/api${path}`);
        }
      }
      if (ts.isIdentifier(node)) {
        const symbol = real(checker.getSymbolAtLocation(node));
        const [target] = symbol?.declarations ?? [];
        if (symbol && target) {
          const parent = target.parent && (ts.isInterfaceDeclaration(target.parent) ? target.parent.name.text : '');
          if (parent === 'WorkspaceData' || parent === 'NotePanelProps' || parent === 'WorkspaceViewProps') {
            if (NOTES_WRITE.has(symbol.name)) found.scopes.add('notes.write');
            else if (NOTES_READ.has(symbol.name)) found.scopes.add('notes.read');
          }
          if (symbol.name === 'useWorkspaceEntities') found.scopes.add('entities.read');
          for (const one of symbol.declarations ?? []) {
            if (ts.isSourceFile(one) || outside(one.getSourceFile().fileName)) continue;
            if (ts.isInterfaceDeclaration(one.parent) && one.parent.name.text === 'ModuloCoreAPI') { const made = implementation.get(symbol.name); if (made) found.uses.add(made); continue; }
            if (ts.isParameter(one) || ts.isTypeElement(one) || ts.isInterfaceDeclaration(one) || ts.isTypeAliasDeclaration(one) || ts.isTypeParameterDeclaration(one)) continue;
            // Only what stands at the top of a file, or a member of it, is a step of its own; the rest is inside what is being read.
            if (one !== declaration && !contains(declaration, one)) found.uses.add(one);
          }
        }
      }
      ts.forEachChild(node, walk);
    };
    ts.forEachChild(declaration, walk);
    return found;
  }
  const contains = (outer: ts.Node, inner: ts.Node) => outer.getSourceFile() === inner.getSourceFile() && outer.pos <= inner.pos && inner.end <= outer.end;

  /** Modules that a factory loads for this plugin alone: `'its-id': () => import(…)` or `id === 'its-id' ? await import(…) : …`. */
  function loadedFor(file: ts.SourceFile, plugin: string): ts.Declaration[] {
    const found: ts.Declaration[] = [];
    const walk = (node: ts.Node, mine: boolean): void => {
      if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name)) mine = node.name.text === plugin;
      if (ts.isConditionalExpression(node)) mine = node.condition.getText().includes(`'${plugin}'`);
      if (mine && ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const module = checker.getSymbolAtLocation(node.arguments[0]);
        for (const one of module ? checker.getExportsOfModule(module) : []) found.push(...(real(one)?.declarations ?? []));
      }
      ts.forEachChild(node, (child) => walk(child, mine));
    };
    walk(file, false);
    return found;
  }

  return (plugin: string, file: string, name: string): Reach => {
    const module = checker.getSymbolAtLocation(program.getSourceFile(file)!)!;
    const entry = checker.getExportsOfModule(module).find((one) => one.name === name);
    if (!entry) throw new Error(`${relative(dirname(source), file)} exports no ${name}`);
    const queue: ts.Node[] = [...(real(entry)!.declarations ?? []), ...loadedFor(program.getSourceFile(file)!, plugin)], seen = new Set<ts.Node>(queue);
    const scopes = new Set<string>(), hosts = new Set<string>();
    let images = false;
    for (let node = queue.pop(); node; node = queue.pop()) {
      const found = visit(node);
      found.scopes.forEach((one) => scopes.add(one));
      found.hosts.forEach((one) => hosts.add(one));
      images ||= found.images;
      for (const next of found.uses) if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
    if (scopes.has('notes.write')) scopes.delete('notes.read');
    return { db_scope: [...scopes].sort(), hosts: [...hosts].sort(), images };
  };
}
