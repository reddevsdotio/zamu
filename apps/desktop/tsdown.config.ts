import { defineConfig, type UserConfig } from 'tsdown';

// The main process and the two preloads, each bundled into one CommonJS file under dist/ with
// everything but Electron inside, so the package needs no node_modules. Sandboxed preloads can only
// require('electron'), and they can't be ES modules.
const shared: UserConfig = {
  format: 'cjs',
  platform: 'node',
  target: 'node24',
  dts: false,
  fixedExtension: true,
  deps: { neverBundle: ['electron'], onlyBundle: false },
};

export default defineConfig([
  { ...shared, entry: { index: 'src/main/index.ts' }, outDir: 'dist/main', clean: true },
  // One build per preload: a shared chunk would be a second file, which a sandboxed preload can't load.
  { ...shared, entry: { server: 'src/preload/server.ts' }, outDir: 'dist/preload', clean: false },
  { ...shared, entry: { app: 'src/preload/app.ts' }, outDir: 'dist/preload', clean: false },
]);
