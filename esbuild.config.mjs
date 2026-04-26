import { build } from 'esbuild';
import { nodeExternalsPlugin } from 'esbuild-node-externals';
import path from 'path';

build({
  entryPoints: [path.join(process.cwd(), 'src/index.ts')],
  bundle: true,
  platform: 'node',
  outfile: path.join(process.cwd(), 'dist/index.mjs'),
  format: 'esm',
  sourcemap: true,
  plugins: [nodeExternalsPlugin()],
  alias: {
    '@workspace/db': path.resolve(process.cwd(), '../lib/db/src'),
    '@workspace/api-zod': path.resolve(process.cwd(), '../lib/api-zod/src'),
  },
  external: ['pg', 'zod', 'multer', 'xlsx'],
}).catch(() => process.exit(1));
