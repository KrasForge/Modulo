/** For a frame of a plugin: the services of the desktop shell that its manifest grants, reached through Modulo's page. */
export function provideDesktop(services: Record<string, Record<string, unknown>>): void {
  window.moduloDesktop = { isDesktop: true, platform: 'desktop', versions: { electron: '', chrome: '', node: '' }, ...services } as unknown as Window['moduloDesktop'];
}
