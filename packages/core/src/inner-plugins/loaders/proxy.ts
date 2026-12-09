import type { Plugin as PluginType } from '@rsdoctor/shared/types';
import { Utils as BuildUtils } from '@/build-utils/build';
import { logger } from '@/logger';
import type { ProxyLoaderOptions } from '../../types';
import {
  getInternalLoaderOptions,
  getOriginLoaderModule,
  reportLoader,
  shouldSkipLoader,
} from '../utils';

type CacheAwareLoaderContext = PluginType.LoaderContext<ProxyLoaderOptions> & {
  addBuildDependency(file: string): void;
};

function addCacheMarkerDependency(
  context: PluginType.LoaderContext<ProxyLoaderOptions>,
) {
  const { cacheMarkerPath } = getInternalLoaderOptions(context);
  if (cacheMarkerPath) {
    (context as CacheAwareLoaderContext).addBuildDependency(cacheMarkerPath);
  }
}

type LoaderContext = PluginType.LoaderContext<ProxyLoaderOptions>;
type LoaderResult = ReturnType<
  PluginType.LoaderDefinition<ProxyLoaderOptions, object>
>;

function runTimedLoader(
  context: LoaderContext,
  isPitch: boolean,
  input: string | Buffer,
  run: (
    context: ReturnType<typeof BuildUtils.createLoaderContextTrap>,
  ) => LoaderResult,
): LoaderResult {
  const start = Date.now();
  const startHRTime = process.hrtime();
  const report = (
    sync: boolean,
    error: Error | null | undefined,
    result: string | Buffer | null,
    sourceMap?: string | PluginType.SourceMap,
  ) => {
    try {
      return reportLoader(
        context,
        start,
        startHRTime,
        isPitch,
        sync,
        isPitch && error
          ? `Loader Pitch ${sync ? 'Sync' : 'Async'} Error`
          : input.toString(),
        error,
        result,
        sourceMap,
      );
    } catch (reportError) {
      logger.debug(
        `${(reportError as Error).message}`,
        '[RspackPlugin.ReportLoader][error]',
      );
      return undefined;
    }
  };
  const trap = BuildUtils.createLoaderContextTrap.call(
    context,
    (error, result, sourceMap) => report(false, error, result, sourceMap),
  );

  let result: LoaderResult;
  try {
    result = run(trap);
  } catch (error) {
    const pending = report(true, error as Error, null);
    if (pending) {
      return pending.then(() => {
        throw error;
      });
    }
    throw error;
  }

  if (result && !(result instanceof Promise)) {
    const pending = report(true, null, result);
    if (pending) return pending.then(() => result);
  }
  return result;
}

const loaderModule: PluginType.LoaderDefinition<ProxyLoaderOptions, object> =
  function (...args) {
    if (shouldSkipLoader(this)) {
      this.callback(null, ...args);
      return;
    }
    addCacheMarkerDependency(this);
    const mod = getOriginLoaderModule(this);
    if (mod.default) {
      if (mod.raw === false && Buffer.isBuffer(args[0])) {
        args[0] = args[0].toString();
      }
      return (
        runTimedLoader(this, false, args[0], (trap) =>
          mod.default.apply(trap, args),
        ) || ''
      );
    }
    this.callback(null, ...args);
  };

export const pitch = function (
  this: LoaderContext,
  ...args: [] | Parameters<PluginType.PitchLoaderDefinitionFunction>
) {
  if (shouldSkipLoader(this)) return;
  addCacheMarkerDependency(this);
  const mod = getOriginLoaderModule(this);
  if (typeof mod.pitch === 'function') {
    return runTimedLoader(this, true, '', (trap) =>
      Reflect.apply(mod.pitch, trap, args),
    );
  }
};

// set `raw: true` for every resources, so that can control the result for the correct loader.
// @ts-ignore
loaderModule.raw = true;
loaderModule.pitch = pitch;
export const raw = true;

export default loaderModule;
