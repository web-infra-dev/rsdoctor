import path from 'path-browserify';
import { getBrotliSize } from '../../../common/brotli';
import { SDK } from '../../../types';
import { isEmpty, pick } from '../../../common/lodash';
import { DEFAULT_GZIP_LEVEL, getGzipSize } from '../../../common/gzip';
import { ParseBundle } from '../../types/transform';

const timers = new Map<string, number>();

const time = (label: string) => {
  if (!process.env.DEBUG || timers.has(label)) {
    return;
  }
  timers.set(label, Date.now());
};

const timeEnd = (label: string) => {
  if (!process.env.DEBUG) {
    return;
  }
  const start = timers.get(label);
  if (start == null) {
    return;
  }
  console.debug(`Timer '${label}' ended: ${Date.now() - start}ms`);
  timers.delete(label);
};

const logger = {
  warn(message: string) {
    console.warn(message);
  },
};

interface CompressionOptions {
  brotli?: boolean;
  brotliLevel?: number;
  gzip?: boolean;
  gzipLevel?: number;
}

function tryGetGzipSize(
  content: string | undefined,
  { gzip = true, gzipLevel = DEFAULT_GZIP_LEVEL }: CompressionOptions,
) {
  if (!gzip || !content) {
    return undefined;
  }
  try {
    return getGzipSize(content, gzipLevel);
  } catch {
    return undefined;
  }
}

function tryGetBrotliSize(
  content: string | undefined,
  options: CompressionOptions,
) {
  if (!options.brotli || !content) return undefined;
  try {
    return getBrotliSize(content, options.brotliLevel);
  } catch {
    return undefined;
  }
}

export type ParsedModuleSizeData = {
  [x: string]: { size: number; sizeConvert: string; content: string };
};
/**
 * The following code is modified based on
 * https://github.com/webpack-contrib/webpack-bundle-analyzer/blob/8a3d3f0f40010f2b41ccd28519eda5a44e13da3e/src/analyzer.js#L20
 *
 * MIT Licensed
 * Author th0r
 * Copyright JS Foundation and other contributors.
 * https://github.com/webpack-contrib/webpack-bundle-analyzer/blob/44bd8d0f9aa3b098e271af220096ea70cc44bc9e/LICENSE
 */
export async function getAssetsModulesData(
  moduleGraph: SDK.ModuleGraphInstance,
  chunkGraph: SDK.ChunkGraphInstance,
  bundleDir: string,
  opts: {
    parseBundle?: ParseBundle;
  } & CompressionOptions,
  sourceMapSets: Map<string, string> = new Map(),
  assetsWithoutSourceMap?: Set<string>,
) {
  const compressionOptions: CompressionOptions = {
    brotli: opts.brotli,
    brotliLevel: opts.brotliLevel,
    gzip: opts.gzip,
    gzipLevel: opts.gzipLevel,
  };

  const allModules = moduleGraph.getModules();
  if (compressionOptions.gzip === false) {
    for (const module of allModules) {
      module.setSize({ gzipSize: 0 });
    }
  }

  for (const module of allModules) {
    module.setSize({ brotliSize: undefined });
  }

  // Parse assets with sourcemap using sourcemap data
  if (sourceMapSets.size > 0) {
    time(`Start Parse bundle by sourcemap.`);
    // A file can occur in multiple layers. Group once instead of scanning
    // the graph for each source map path.
    const modulesByPath = new Map<string, SDK.ModuleInstance[]>();
    for (const module of allModules) {
      const matches = modulesByPath.get(module.path);
      if (matches) {
        matches.push(module);
      } else {
        modulesByPath.set(module.path, [module]);
      }
    }
    for (const [modulePath, codes] of sourceMapSets.entries()) {
      const matches = modulesByPath.get(modulePath);
      if (!matches) continue;
      const gzipSize = tryGetGzipSize(codes, compressionOptions);
      const brotliSize = tryGetBrotliSize(codes, compressionOptions);
      for (const module of matches) {
        module.setSize({
          parsedSize: codes.length,
          gzipSize,
          brotliSize,
        });
        module.setSource({ parsedSource: codes });
      }
    }
    timeEnd(`Start Parse bundle by sourcemap.`);
  }

  // Parse assets without sourcemap using AST parsing
  // Use AST parsing if:
  // 1. There are assets without sourcemap (assetsWithoutSourceMap is provided and not empty)
  // 2. OR there's no sourcemap at all (sourceMapSets.size < 1) as fallback
  const shouldUseASTParsing =
    opts.parseBundle &&
    ((assetsWithoutSourceMap && assetsWithoutSourceMap.size > 0) ||
      sourceMapSets.size < 1);
  if (shouldUseASTParsing) {
    time(`Start Parse bundle by AST.`);
    const { parseBundle = () => ({}) as ReturnType<ParseBundle> } = opts || {};

    const assets = chunkGraph.getAssets();
    const modules = moduleGraph.getModules();

    if (bundleDir && assets.length) {
      // Trying to parse bundle assets and get real module sizes if `bundleDir` is provided
      const bundlesSources: Record<string, unknown> = {};
      const parsedModules: ParsedModuleSizeData = {};

      for (const asset of assets) {
        // If assetsWithoutSourceMap is provided, only parse assets without sourcemap
        // Otherwise (fallback case), parse all assets
        if (
          assetsWithoutSourceMap &&
          assetsWithoutSourceMap.size > 0 &&
          !assetsWithoutSourceMap.has(asset.path)
        ) {
          continue;
        }

        const assetFile = path.join(bundleDir, asset.path);
        let bundleInfo: ReturnType<ParseBundle>;
        try {
          bundleInfo = parseBundle(assetFile, modules);
        } catch (err: any) {
          const { code = '', message } = err;
          const msg = code === 'ENOENT' ? 'no such file' : message;
          if (process.env.DEVTOOLS_NODE_DEV === '1') {
            logger.warn(`Error parsing bundle asset "${assetFile}": ${msg}`);
          }

          continue;
        }

        bundlesSources[asset.path] = pick(bundleInfo, ['src', 'runtimeSrc']);
        Object.assign(parsedModules, bundleInfo?.modules || {});
      }

      if (isEmpty(bundlesSources)) {
        if (process.env.DEVTOOLS_DEV) {
          logger.warn(
            '\nNo bundles were parsed. Analyzer will show only original module sizes from stats file.\n',
          );
        }
      } else {
        transformAssetsModulesData(
          parsedModules,
          moduleGraph,
          compressionOptions,
        );
      }
    }
    timeEnd(`Start Parse bundle by AST.`);
  }

  if (compressionOptions.brotli) {
    for (const module of moduleGraph.getModules()) {
      if (module.getSize().brotliSize !== undefined) continue;
      const source = module.getSource();
      module.setSize({
        brotliSize: tryGetBrotliSize(
          source.parsedSource || source.source,
          compressionOptions,
        ),
      });
    }
  }

  if (compressionOptions.gzip !== false) {
    for (const module of moduleGraph.getModules()) {
      if (module.getSize().gzipSize > 0) {
        continue;
      }
      const source = module.getSource();
      const gzipSize = tryGetGzipSize(
        source.parsedSource || source.source,
        compressionOptions,
      );
      if (gzipSize !== undefined) {
        module.setSize({ gzipSize });
      }
    }
  }
}

export function transformAssetsModulesData(
  parsedModulesData: ParsedModuleSizeData,
  moduleGraph: SDK.ModuleGraphInstance,
  compressionOptions: CompressionOptions = {},
) {
  if (!moduleGraph) return;
  Object.entries(parsedModulesData).forEach(([moduleId, parsedData]) => {
    const module = moduleGraph.getModuleByIdentifier(moduleId ?? '');
    const gzipSize = tryGetGzipSize(parsedData?.content, compressionOptions);
    module?.setSize({
      parsedSize: parsedData?.size,
      brotliSize: tryGetBrotliSize(parsedData?.content, compressionOptions),
      gzipSize,
    });
    module?.setSource({ parsedSource: parsedData?.content || '' });
  });
}
