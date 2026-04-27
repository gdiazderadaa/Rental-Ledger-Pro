import { build } from 'esbuild';
import { nodeExternalsPlugin } from 'esbuild-node-externals';
import path from 'path';
import { fileURLToPath } from 'url';

// Siempre resolver desde la raíz del monorepo
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)));

build({
  entryPoints: [path.join(rootDir, 'apps/api/src/index.ts')],
  bundle: true,
  platform: 'node',
  outfile: path.join(rootDir, 'apps/api/dist/index.mjs'),
  format: 'esm',
  sourcemap: true,
  plugins: [nodeExternalsPlugin()],
  alias: {
    '@workspace/db': path.resolve(rootDir, 'lib/db/src'),
    '@workspace/api-zod': path.resolve(rootDir, 'lib/api-zod/src'),
  },
  external: ['pg', 'zod', 'multer', 'xlsx'],
}).catch(() => process.exit(1));
